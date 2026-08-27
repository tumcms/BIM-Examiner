"""
Checker API routes.
Provides IFC analysis, auto-grading, and BCF topic extraction for submissions.
"""
import csv
import io
import logging
import tempfile
import xml.dom.minidom as minidom
import zipfile
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import and_
from sqlalchemy.orm import Session

from app.api.deps import db_dep
from app.core.time import now_utc_iso
from app.data.builtin_rulesets import get_builtin_ruleset
from app.db import models
from app.db.session import SessionLocal
from app.services.bcf_checker import extract_bcf_topics
from app.services.metrics_reporting import (
    as_float,
    group_value_for,
    stats_from_values,
    viewer_perf,
)
from app.services.model_checker import (
    analyze_ifc,
    auto_grade_assignment1,
    check_parameter_on_elements,
)
from app.services.ids_checker import run_ids_check
from app.services.resource_metrics import measure_resources
from app.services.submission_metrics import (
    mark_submission_conversion_failure,
    mark_submission_grading_meta,
    record_metric_event,
    update_submission_performance_meta,
)
from app.services.xkt_converter import (
    get_xkt_cache_path,
    get_or_convert_xkt_with_metrics,
    is_xkt_cache_valid,
)


logger = logging.getLogger(__name__)


class ParameterCheckRequest(BaseModel):
    param_name: str = Field(..., min_length=1, max_length=256)
    element_types: Optional[list[str]] = Field(
        default=None,
        description=(
            "IFC class names to inspect, e.g. ['IfcWall', 'IfcBeam']. "
            "Defaults to walls, beams, columns and slabs when omitted."
        ),
    )


class IdsCheckRequest(BaseModel):
    idsFileId: int = Field(..., ge=1)
    scoringMode: str = Field(default="proportional", pattern=r"^(proportional|all_or_nothing)$")

router = APIRouter(prefix="/checker", tags=["checker"])


_AUTO_GRADE_KEYS = {
    "ifc_schema",
    "spatial_breakdown",
    "room_setup",
    "room_areas",
    "obj_types",
    "wall_types",
}


def _get_submission(submission_id: int, db: Session) -> models.Submission:
    sub = db.query(models.Submission).filter(models.Submission.id == submission_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found")
    return sub


def _require_ifc(sub: models.Submission) -> str:
    if not sub.ifc_path:
        raise HTTPException(status_code=404, detail="No IFC file associated with this submission")
    if not Path(sub.ifc_path).is_file():
        raise HTTPException(status_code=404, detail="IFC file not found on disk")
    return sub.ifc_path


def _require_bcf(sub: models.Submission) -> str:
    if not sub.bcfzip_path:
        raise HTTPException(status_code=404, detail="No BCF file associated with this submission")
    if not Path(sub.bcfzip_path).is_file():
        raise HTTPException(status_code=404, detail="BCF file not found on disk")
    return sub.bcfzip_path


def _sum_scores(data: dict) -> float:
    total = 0.0
    for value in data.values():
        if isinstance(value, (int, float)):
            total += float(value)
    return total


def _assignment1_snapshot() -> dict:
    ruleset = get_builtin_ruleset("assignment-1-ifc-modeling")
    if not ruleset:
        return {}

    return {
        "capturedAt": now_utc_iso(),
        "assignmentNo": 1,
        "rulesets": [
            {
                "id": ruleset["id"],
                "name": ruleset["name"],
                "source": "builtin",
                "version": ruleset["version"],
                "versionTag": ruleset["versionTag"],
                "effectiveFrom": ruleset["effectiveFrom"],
                "assignmentNo": ruleset["assignmentNo"],
                "disabledChecks": [],
                "checks": ruleset["checks"],
            }
        ],
    }


def _stats_or_none(values: list[float]) -> dict | None:
    """Min/max/mean/median/p95/count, or None when there are no samples.

    Superset of the old {min, max}-only shape: existing consumers that only
    read .min/.max keep working, new consumers can read median/p95/count too.
    """
    if not values:
        return None
    return stats_from_values(values, digits=2)


def _stats_or_zero(values: list[float]) -> dict:
    """Like _stats_or_none, but falls back to a {min: 0, max: 0, ...} row
    instead of None, matching fields that were previously defaulted with
    `_range(values) or {"min": 0.0, "max": 0.0}`."""
    stats = stats_from_values(values, digits=2)
    if stats["count"] == 0:
        stats["min"] = 0.0
        stats["max"] = 0.0
    return stats


async def _warm_xkt_cache_task(submission_ids: list[int], batch_tag: str) -> None:
    ok = 0
    fail = 0
    db = SessionLocal()
    try:
        for submission_id in submission_ids:
            sub = db.query(models.Submission).filter(models.Submission.id == submission_id).first()
            if not sub or not sub.ifc_path:
                fail += 1
                logger.warning("XKT cache warmup skipped for missing submission %s", submission_id)
                continue

            path = Path(sub.ifc_path)
            file_size = path.stat().st_size if path.is_file() else None
            try:
                result = await get_or_convert_xkt_with_metrics(path)
                update_submission_performance_meta(sub, result)
                xkt_path = get_xkt_cache_path(path)
                result_size = xkt_path.stat().st_size if xkt_path.is_file() else None
                record_metric_event(
                    db,
                    sub,
                    kind="xkt_conversion" if not result.cache_hit else "xkt_cache_hit",
                    outcome="success",
                    elapsed_s=result.elapsed_s,
                    file_size_bytes=file_size,
                    result_size_bytes=result_size,
                    batch_tag=batch_tag,
                )
                db.commit()
                ok += 1
                logger.info("XKT cache warmed for %s", path)
            except Exception as exc:  # noqa: BLE001
                db.rollback()
                fail += 1
                mark_submission_conversion_failure(sub, str(exc))
                record_metric_event(
                    db,
                    sub,
                    kind="xkt_conversion",
                    outcome="failure",
                    file_size_bytes=file_size,
                    error=str(exc),
                    batch_tag=batch_tag,
                )
                db.commit()
                logger.warning("XKT cache warmup failed for %s: %s", path, exc)
    finally:
        db.close()

    logger.info(
        "Bulk IFC auto-grade XKT warmup finished (batch=%s): ok=%d, failed=%d",
        batch_tag,
        ok,
        fail,
    )


@router.get("/submissions/{submission_id}/ifc-analysis")
def get_ifc_analysis(submission_id: int, db: Session = Depends(db_dep)):
    """Full IFC model analysis: products, spaces, storeys, spatial breakdown."""
    sub = _get_submission(submission_id, db)
    ifc_path = _require_ifc(sub)
    file_size = Path(ifc_path).stat().st_size
    try:
        with measure_resources() as usage:
            result = analyze_ifc(ifc_path)
    except Exception as exc:
        record_metric_event(
            db, sub, kind="ifc_analysis", outcome="failure",
            file_size_bytes=file_size, error=str(exc),
        )
        db.commit()
        raise HTTPException(status_code=500, detail=f"IFC analysis failed: {exc}") from exc

    record_metric_event(
        db, sub, kind="ifc_analysis", outcome="success",
        elapsed_s=usage.elapsed_s, file_size_bytes=file_size,
        rss_delta_mb=usage.rss_delta_mb,
    )
    db.commit()
    return result


@router.get("/submissions/{submission_id}/auto-grade")
def get_auto_grade(submission_id: int, db: Session = Depends(db_dep)):
    """
    Run the automated Assignment 1 rubric checker.
    Returns partial scores for: ifc_schema, spatial_breakdown, room_setup,
    room_areas, obj_types, wall_types.
    The `overall_design` criterion requires manual grading.
    """
    sub = _get_submission(submission_id, db)
    ifc_path = _require_ifc(sub)
    file_size = Path(ifc_path).stat().st_size
    try:
        with measure_resources() as usage:
            result = auto_grade_assignment1(ifc_path)
    except Exception as exc:
        mark_submission_grading_meta(sub, usage.elapsed_s, error=str(exc))
        record_metric_event(
            db, sub, kind="grading", outcome="failure",
            elapsed_s=usage.elapsed_s, file_size_bytes=file_size, error=str(exc),
        )
        db.commit()
        raise HTTPException(status_code=500, detail=f"Auto-grade failed: {exc}") from exc

    mark_submission_grading_meta(sub, usage.elapsed_s, resource_usage=usage)
    record_metric_event(
        db, sub, kind="grading", outcome="success",
        elapsed_s=usage.elapsed_s, file_size_bytes=file_size, rss_delta_mb=usage.rss_delta_mb,
    )
    db.commit()
    return result


@router.post("/submissions/auto-grade-all-ifc")
async def auto_grade_all_ifc(
    background_tasks: BackgroundTasks,
    assignment_no: int = 1,
    db: Session = Depends(db_dep),
):
    """
    Run Assignment 1 IFC auto-grading for every uploaded IFC in the selected
    assignment, persist the auto scores, and warm/reuse XKT cache entries.
    """
    if assignment_no != 1:
        raise HTTPException(
            status_code=400,
            detail="Bulk IFC auto-grade currently supports Assignment 1 only.",
        )

    submissions = (
        db.query(models.Submission)
        .filter(
            models.Submission.assignment_no == assignment_no,
            models.Submission.ifc_path.isnot(None),
        )
        .order_by(models.Submission.id.asc())
        .all()
    )

    batch_tag = f"auto-grade-all-ifc:{now_utc_iso()}"

    file_size_mb: list[float] = []
    size_reductions: list[float] = []
    failures: list[dict[str, str | int]] = []
    xkt_warmup_submission_ids: list[int] = []
    conversion_times: list[float] = []
    cached_load_times: list[float] = []
    grading_times: list[float] = []
    models_analyzed = 0
    evaluations_updated = 0
    cache_hits = 0
    conversion_check_failures = 0
    existing_ifc_count = 0
    snapshot = _assignment1_snapshot()

    for sub in submissions:
        ifc_path = Path(sub.ifc_path or "")
        if not ifc_path.is_file():
            failures.append(
                {
                    "submission_id": sub.id,
                    "stage": "ifc_file",
                    "message": "IFC file not found on disk",
                }
            )
            continue

        existing_ifc_count += 1
        ifc_size = ifc_path.stat().st_size
        file_size_mb.append(ifc_size / (1024 * 1024))
        update_submission_performance_meta(sub)

        try:
            with measure_resources() as grade_usage:
                grade_result = auto_grade_assignment1(str(ifc_path))
            mark_submission_grading_meta(sub, grade_usage.elapsed_s, resource_usage=grade_usage)
            record_metric_event(
                db, sub, kind="grading", outcome="success",
                elapsed_s=grade_usage.elapsed_s, file_size_bytes=ifc_size,
                rss_delta_mb=grade_usage.rss_delta_mb, batch_tag=batch_tag,
            )
            grading_times.append(grade_usage.elapsed_s)
            auto_scores = {
                key: float(value)
                for key, value in grade_result.items()
                if key in _AUTO_GRADE_KEYS and isinstance(value, (int, float))
            }

            ev = (
                db.query(models.Evaluation)
                .filter(
                    models.Evaluation.student_id == sub.student_id,
                    models.Evaluation.assignment_no == assignment_no,
                )
                .first()
            )
            if not ev:
                ev = models.Evaluation(
                    student_id=sub.student_id,
                    assignment_no=assignment_no,
                    data={},
                    ruleset_snapshot=snapshot,
                    total_score=0.0,
                )
                db.add(ev)
                db.flush()

            merged_data = dict(ev.data or {})
            merged_data.update(auto_scores)
            ev.data = merged_data
            if not ev.ruleset_snapshot:
                ev.ruleset_snapshot = snapshot
            ev.total_score = _sum_scores(merged_data)

            models_analyzed += 1
            evaluations_updated += 1
        except Exception as exc:  # noqa: BLE001
            mark_submission_grading_meta(sub, grade_usage.elapsed_s, error=str(exc))
            record_metric_event(
                db, sub, kind="grading", outcome="failure",
                elapsed_s=grade_usage.elapsed_s, file_size_bytes=ifc_size,
                error=str(exc), batch_tag=batch_tag,
            )
            failures.append(
                {
                    "submission_id": sub.id,
                    "stage": "auto_grade",
                    "message": str(exc),
                }
            )

        was_cached = is_xkt_cache_valid(ifc_path)
        if was_cached:
            cache_hits += 1
            try:
                result = await get_or_convert_xkt_with_metrics(ifc_path)
                update_submission_performance_meta(sub, result)
                cached_load_times.append(result.elapsed_s)
                xkt_path = get_xkt_cache_path(ifc_path)
                xkt_size = xkt_path.stat().st_size
                record_metric_event(
                    db, sub, kind="xkt_cache_hit", outcome="success",
                    elapsed_s=result.elapsed_s, file_size_bytes=ifc_size,
                    result_size_bytes=xkt_size, batch_tag=batch_tag,
                )
                if ifc_size > 0 and xkt_size > 0:
                    size_reductions.append((1 - (xkt_size / ifc_size)) * 100)
            except Exception as exc:  # noqa: BLE001
                conversion_check_failures += 1
                mark_submission_conversion_failure(sub, str(exc))
                record_metric_event(
                    db, sub, kind="xkt_cache_hit", outcome="failure",
                    file_size_bytes=ifc_size, error=str(exc), batch_tag=batch_tag,
                )
                failures.append(
                    {
                        "submission_id": sub.id,
                        "stage": "xkt_cache_hit",
                        "message": str(exc),
                    }
                )
        else:
            xkt_warmup_submission_ids.append(sub.id)

        perf = (sub.index_meta or {}).get("viewer_performance", {})
        if isinstance(perf, dict) and isinstance(perf.get("first_conversion_s"), (int, float)):
            conversion_times.append(float(perf["first_conversion_s"]))

    db.commit()

    if xkt_warmup_submission_ids:
        background_tasks.add_task(_warm_xkt_cache_task, xkt_warmup_submission_ids, batch_tag)

    avg_size_reduction = (
        round(sum(size_reductions) / len(size_reductions), 1)
        if size_reductions
        else 0.0
    )

    return {
        "status": "ok",
        "message": (
            "IFC auto-grade finished successfully."
            if not failures
            else "IFC auto-grade finished with issues."
        ),
        "batch_tag": batch_tag,
        "assignment_no": assignment_no,
        "models_analyzed": models_analyzed,
        "ifc_files": existing_ifc_count,
        "evaluations_updated": evaluations_updated,
        "file_size_mb": _stats_or_none(file_size_mb),
        "conversion_time_s": _stats_or_zero(conversion_times),
        "average_conversion_time_s": (
            round(sum(conversion_times) / len(conversion_times), 2)
            if conversion_times
            else 0.0
        ),
        "cached_load_time_s": _stats_or_zero(cached_load_times),
        "grading_time_s": _stats_or_zero(grading_times),
        "average_grading_time_s": (
            round(sum(grading_times) / len(grading_times), 2)
            if grading_times
            else 0.0
        ),
        "average_size_reduction_percent": avg_size_reduction,
        "cache_hits": cache_hits,
        # Only counts failures observed synchronously in this request (cache-hit
        # lookups that raised). Fresh conversions for uncached files are queued
        # to _warm_xkt_cache_task and run *after* this response is sent, so
        # their outcomes can't be known yet — look them up afterwards via
        # GET /checker/metric-events?batch_tag=<batch_tag> (this response's
        # batch_tag), or per-submission viewer_performance.failed_count.
        "conversion_failures": conversion_check_failures,
        "cache_warmup_enqueued": len(xkt_warmup_submission_ids),
        "cache_warmup_status": "queued" if xkt_warmup_submission_ids else "already_warm",
        "failures": failures,
    }


_ASSIGNMENT_RULESET_IDS: dict[int, str] = {
    1: "assignment-1-ifc-modeling",
    2: "assignment-2-bcf-checks",
    3: "assignment-3-rendering",
}


def _score_from_parameter_result(result: dict, max_score: float) -> float:
    summary = result.get("summary") or {}
    if not summary.get("total"):
        return 0.0
    raw = summary.get("pass_rate", 0.0) * max_score
    return max(0.0, min(max_score, round(raw * 2) / 2))


def _score_from_ids_result(result: dict, max_score: float) -> float:
    raw = result.get("score_ratio", 0.0) * max_score
    return max(0.0, min(max_score, round(raw * 2) / 2))


def _ruleset_snapshot_for_use_case(
    assignment_no: int,
    builtin_ruleset: dict | None,
    custom_ruleset: "models.CustomRuleset | None",
    custom_key: str | None,
    builtin_disabled: list[str],
    custom_disabled: list[str],
) -> dict:
    rulesets: list[dict] = []
    if builtin_ruleset:
        rulesets.append({
            "id": builtin_ruleset["id"],
            "name": builtin_ruleset["name"],
            "source": "builtin",
            "version": builtin_ruleset["version"],
            "versionTag": builtin_ruleset["versionTag"],
            "effectiveFrom": builtin_ruleset["effectiveFrom"],
            "assignmentNo": builtin_ruleset["assignmentNo"],
            "disabledChecks": builtin_disabled,
            "checks": builtin_ruleset["checks"],
        })
    if custom_ruleset and custom_key:
        rulesets.append({
            "id": custom_key,
            "name": custom_ruleset.name,
            "source": "custom",
            "assignmentNo": assignment_no,
            "disabledChecks": custom_disabled,
            "checks": custom_ruleset.checks,
        })
    return {
        "capturedAt": now_utc_iso(),
        "assignmentNo": assignment_no,
        "rulesets": rulesets,
    }


@router.post("/use-cases/{use_case_id}/regrade")
def regrade_use_case(
    use_case_id: int,
    assignment_no: int = Query(..., ge=1, le=3),
    db: Session = Depends(db_dep),
):
    """
    Re-run auto-grading for every student in this Usecase with a submission for
    `assignment_no`, using whatever ruleset is currently selected for it in the
    Ruleset Catalog (the built-in per-assignment ruleset + the assigned custom
    ruleset, respecting individually disabled checks). Auto-gradable criteria are
    overwritten with fresh results; manually-graded criteria are left untouched.
    """
    use_case = db.query(models.UseCase).filter(models.UseCase.id == use_case_id).first()
    if not use_case:
        raise HTTPException(status_code=404, detail="Use case not found")

    active_ids = set(use_case.active_ruleset_ids or [])
    disabled_map: dict[str, list[str]] = use_case.disabled_check_keys or {}
    overrides: dict[str, str] = use_case.assignment_ruleset_overrides or {}

    builtin_id = _ASSIGNMENT_RULESET_IDS.get(assignment_no)
    builtin_ruleset = get_builtin_ruleset(builtin_id) if builtin_id and builtin_id in active_ids else None
    builtin_disabled = set(disabled_map.get(builtin_id, [])) if builtin_id else set()

    custom_key = overrides.get(str(assignment_no))
    custom_ruleset: models.CustomRuleset | None = None
    if custom_key and custom_key in active_ids:
        try:
            custom_id = int(custom_key.replace("custom-", ""))
        except ValueError:
            custom_id = None
        if custom_id is not None:
            custom_ruleset = db.query(models.CustomRuleset).filter(models.CustomRuleset.id == custom_id).first()
    custom_disabled = set(disabled_map.get(custom_key, [])) if custom_key else set()

    if not builtin_ruleset and not custom_ruleset:
        return {
            "status": "ok",
            "message": f"No auto-gradable rulesets are active for Assignment {assignment_no}.",
            "use_case_id": use_case_id,
            "assignment_no": assignment_no,
            "students_total": 0,
            "evaluations_updated": 0,
            "failures": [],
        }

    active_builtin_keys = {
        c["key"] for c in (builtin_ruleset["checks"] if builtin_ruleset else [])
    } - builtin_disabled
    active_custom_keys = {
        c["key"] for c in (custom_ruleset.checks if custom_ruleset else [])
    } - custom_disabled
    active_key_set = active_builtin_keys | active_custom_keys

    snapshot = _ruleset_snapshot_for_use_case(
        assignment_no, builtin_ruleset, custom_ruleset, custom_key,
        sorted(builtin_disabled), sorted(custom_disabled),
    )

    submissions = (
        db.query(models.Submission)
        .join(models.Student, models.Submission.student_id == models.Student.id)
        .filter(
            models.Student.use_case_id == use_case_id,
            models.Submission.assignment_no == assignment_no,
        )
        .order_by(models.Submission.id.asc())
        .all()
    )

    batch_tag = f"use-case-regrade:{use_case_id}:{assignment_no}:{now_utc_iso()}"
    failures: list[dict] = []
    evaluations_updated = 0

    for sub in submissions:
        auto_scores: dict[str, float] = {}

        if builtin_ruleset and assignment_no == 1:
            if sub.ifc_path and Path(sub.ifc_path).is_file():
                try:
                    grade_result = auto_grade_assignment1(sub.ifc_path)
                    for key, value in grade_result.items():
                        if (
                            key in _AUTO_GRADE_KEYS
                            and key not in builtin_disabled
                            and isinstance(value, (int, float))
                        ):
                            auto_scores[key] = float(value)
                except Exception as exc:  # noqa: BLE001
                    failures.append({"submission_id": sub.id, "stage": "auto_grade", "message": str(exc)})
            else:
                failures.append({"submission_id": sub.id, "stage": "ifc_file", "message": "IFC file not found on disk"})

        if builtin_ruleset and assignment_no == 2:
            if sub.bcfzip_path and Path(sub.bcfzip_path).is_file():
                try:
                    bcf_result = _bcf_auto_grade_for_submission(db, sub, sub.bcfzip_path)
                    for key, value in bcf_result.items():
                        if (
                            key in _TITLE_TO_SCORE_KEY.values()
                            and key not in builtin_disabled
                            and isinstance(value, (int, float))
                        ):
                            auto_scores[key] = float(value)
                except HTTPException as exc:
                    failures.append({"submission_id": sub.id, "stage": "bcf_auto_grade", "message": str(exc.detail)})
                except Exception as exc:  # noqa: BLE001
                    failures.append({"submission_id": sub.id, "stage": "bcf_auto_grade", "message": str(exc)})
            else:
                failures.append({"submission_id": sub.id, "stage": "bcf_file", "message": "BCF file not found on disk"})

        if custom_ruleset:
            has_auto_custom_checks = any(
                c.get("checkType") in ("parameter", "ids") and c.get("key") not in custom_disabled
                for c in custom_ruleset.checks
            )
            has_ifc = bool(sub.ifc_path) and Path(sub.ifc_path or "").is_file()
            if has_auto_custom_checks and not has_ifc:
                failures.append({"submission_id": sub.id, "stage": "custom_checks", "message": "No IFC file for this submission"})
            elif has_ifc:
                for check in custom_ruleset.checks:
                    key = check.get("key")
                    check_type = check.get("checkType")
                    if not key or key in custom_disabled or check_type not in ("parameter", "ids"):
                        continue
                    max_score = float(check.get("maxScore") or 0)
                    try:
                        if check_type == "parameter":
                            config = check.get("parameterConfig") or {}
                            result = check_parameter_on_elements(
                                sub.ifc_path,
                                param_name=config.get("paramName", ""),
                                element_types=config.get("elementTypes"),
                            )
                            auto_scores[key] = _score_from_parameter_result(result, max_score)
                        else:
                            config = check.get("idsConfig") or {}
                            ids_file = db.get(models.IdsFile, config.get("idsFileId"))
                            if not ids_file:
                                failures.append({"submission_id": sub.id, "stage": key, "message": "IDS file not found"})
                                continue
                            result = run_ids_check(
                                ifc_path=sub.ifc_path,
                                ids_path=ids_file.stored_path,
                                scoring_mode=config.get("scoringMode", "proportional"),
                            )
                            auto_scores[key] = _score_from_ids_result(result, max_score)
                    except Exception as exc:  # noqa: BLE001
                        failures.append({"submission_id": sub.id, "stage": key, "message": str(exc)})

        if not auto_scores:
            continue

        ev = (
            db.query(models.Evaluation)
            .filter(
                models.Evaluation.student_id == sub.student_id,
                models.Evaluation.assignment_no == assignment_no,
            )
            .first()
        )
        if not ev:
            ev = models.Evaluation(
                student_id=sub.student_id,
                assignment_no=assignment_no,
                data={},
                ruleset_snapshot={},
                total_score=0.0,
            )
            db.add(ev)
            db.flush()

        merged_data = dict(ev.data or {})
        merged_data.update(auto_scores)
        ev.data = merged_data
        ev.ruleset_snapshot = snapshot
        ev.total_score = sum(
            float(merged_data[k]) for k in active_key_set
            if isinstance(merged_data.get(k), (int, float))
        )
        evaluations_updated += 1

    db.commit()

    return {
        "status": "ok",
        "message": (
            f"Regraded {evaluations_updated} student(s) for Assignment {assignment_no}."
            if not failures else
            f"Regraded {evaluations_updated} student(s) for Assignment {assignment_no}, with {len(failures)} issue(s)."
        ),
        "use_case_id": use_case_id,
        "assignment_no": assignment_no,
        "students_total": len(submissions),
        "evaluations_updated": evaluations_updated,
        "batch_tag": batch_tag,
        "failures": failures,
    }


def _grouped_submissions(
    db: Session,
    assignment_no: int,
    group_by: Literal["semester", "dataset", "use_case"],
    groups: list[str] | None,
):
    query = (
        db.query(models.Submission, models.Student, models.Evaluation)
        .join(models.Student, models.Submission.student_id == models.Student.id)
        .outerjoin(
            models.Evaluation,
            and_(
                models.Evaluation.student_id == models.Student.id,
                models.Evaluation.assignment_no == assignment_no,
            ),
        )
        .filter(models.Submission.assignment_no == assignment_no)
        .filter(models.Submission.ifc_path.isnot(None))
    )

    use_case_names = {uc.id: uc.name for uc in db.query(models.UseCase.id, models.UseCase.name)}

    for sub, student, evaluation in query.all():
        if not sub.ifc_path or not Path(sub.ifc_path).is_file():
            continue

        group_value = group_value_for(sub, student, group_by, use_case_names)

        if groups and group_value not in groups:
            continue

        yield group_value, sub, student, evaluation


def _collect_grading_metrics(
    db: Session,
    assignment_no: int,
    group_by: Literal["semester", "dataset", "use_case"],
    groups: list[str] | None,
) -> list[dict]:
    by_group: dict[str, dict] = {}

    for group_value, sub, _student, _evaluation in _grouped_submissions(db, assignment_no, group_by, groups):
        agg = by_group.setdefault(
            group_value,
            {
                "group": group_value,
                "ifc_files_submitted": 0,
                "models_graded": 0,
                "grading_times_s": [],
            },
        )

        agg["ifc_files_submitted"] += 1
        perf = viewer_perf(sub)

        if int(perf.get("grading_count") or 0) > 0 or as_float(perf.get("grading_time_s")) is not None:
            agg["models_graded"] += 1

        grading_s = as_float(perf.get("grading_time_s"))
        if grading_s is not None:
            agg["grading_times_s"].append(grading_s)

    output: list[dict] = []
    for group in sorted(by_group.keys()):
        agg = by_group[group]
        stats = stats_from_values(agg["grading_times_s"])
        total = round(sum(agg["grading_times_s"]), 3)
        output.append(
            {
                "group": agg["group"],
                "ifc_files_submitted": agg["ifc_files_submitted"],
                "models_graded": agg["models_graded"],
                "total_grading_time_s": total,
                "mean_grading_time_per_model_s": stats["mean"],
                "median_grading_time_per_model_s": stats["median"],
                "p95_grading_time_per_model_s": stats["p95"],
            }
        )

    return output


def _collect_grading_metric_details(
    db: Session,
    assignment_no: int,
    group_by: Literal["semester", "dataset", "use_case"],
    groups: list[str] | None,
) -> list[dict]:
    by_group: dict[str, list[dict]] = {}

    for group_value, sub, student, _evaluation in _grouped_submissions(db, assignment_no, group_by, groups):
        perf = viewer_perf(sub)
        grading_time_s = as_float(perf.get("grading_time_s"))

        by_group.setdefault(group_value, []).append(
            {
                "group": group_value,
                "submission_id": sub.id,
                "student_id": student.id,
                "student_name": student.full_name,
                "matriculation_id": student.matriculation_id,
                "model_file": Path(sub.ifc_path).name,
                "grading_time_s": round(grading_time_s, 3) if grading_time_s is not None else None,
            }
        )

    return [
        {"group": group, "rows": sorted(rows, key=lambda r: r["student_name"])}
        for group, rows in sorted(by_group.items())
    ]


RESEARCH_SUITABILITY_KEYS = [
    "suitable",
    "potentially_suitable",
    "needs_manual_review",
    "unsuitable",
    "(unlabeled)",
]


def _collect_grading_quality_metrics(
    db: Session,
    assignment_no: int,
    group_by: Literal["semester", "dataset", "use_case"],
    groups: list[str] | None,
) -> list[dict]:
    by_group: dict[str, dict] = {}

    for group_value, _sub, _student, evaluation in _grouped_submissions(db, assignment_no, group_by, groups):
        agg = by_group.setdefault(
            group_value,
            {
                "group": group_value,
                "scores": [],
                "suitability_counts": {},
            },
        )

        if evaluation is None:
            continue

        agg["scores"].append(evaluation.total_score)
        key = evaluation.research_suitability or "(unlabeled)"
        agg["suitability_counts"][key] = agg["suitability_counts"].get(key, 0) + 1

    output: list[dict] = []
    for group in sorted(by_group.keys()):
        agg = by_group[group]
        stats = stats_from_values(agg["scores"])
        output.append(
            {
                "group": agg["group"],
                "evaluations_scored": stats["count"],
                "mean_total_score": stats["mean"],
                "median_total_score": stats["median"],
                "p95_total_score": stats["p95"],
                "min_total_score": stats["min"],
                "max_total_score": stats["max"],
                "suitability_counts": agg["suitability_counts"],
            }
        )

    return output


@router.get("/grading-quality-report")
def grading_quality_report(
    assignment_no: int = Query(default=1, ge=1, le=3),
    group_by: Literal["semester", "dataset", "use_case"] = Query(default="dataset"),
    groups: list[str] | None = Query(default=None),
    format: Literal["json", "csv"] = Query(default="json"),
    db: Session = Depends(db_dep),
):
    metrics = _collect_grading_quality_metrics(db, assignment_no, group_by, groups)

    if format == "json":
        return metrics

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(
        [
            "group",
            "evaluations_scored",
            "mean_total_score",
            "median_total_score",
            "p95_total_score",
            "min_total_score",
            "max_total_score",
            *RESEARCH_SUITABILITY_KEYS,
        ]
    )
    for row in metrics:
        counts = row["suitability_counts"]
        writer.writerow(
            [
                row["group"],
                row["evaluations_scored"],
                row["mean_total_score"],
                row["median_total_score"],
                row["p95_total_score"],
                row["min_total_score"],
                row["max_total_score"],
                *[counts.get(key, 0) for key in RESEARCH_SUITABILITY_KEYS],
            ]
        )

    out.seek(0)
    filename = f"grading_quality_assignment{assignment_no}_{group_by}.csv"
    return StreamingResponse(
        iter([out.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@router.get("/grading-metrics-report")
def grading_metrics_report(
    assignment_no: int = Query(default=1, ge=1, le=3),
    group_by: Literal["semester", "dataset", "use_case"] = Query(default="dataset"),
    groups: list[str] | None = Query(default=None),
    format: Literal["json", "csv"] = Query(default="json"),
    db: Session = Depends(db_dep),
):
    metrics = _collect_grading_metrics(db, assignment_no, group_by, groups)

    if format == "json":
        return metrics

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(
        [
            "group",
            "ifc_files_submitted",
            "models_graded",
            "total_grading_time_s",
            "mean_grading_time_per_model_s",
            "median_grading_time_per_model_s",
            "p95_grading_time_per_model_s",
        ]
    )
    for row in metrics:
        writer.writerow(
            [
                row["group"],
                row["ifc_files_submitted"],
                row["models_graded"],
                row["total_grading_time_s"],
                row["mean_grading_time_per_model_s"],
                row["median_grading_time_per_model_s"],
                row["p95_grading_time_per_model_s"],
            ]
        )

    out.seek(0)
    filename = f"grading_metrics_assignment{assignment_no}_{group_by}.csv"
    return StreamingResponse(
        iter([out.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@router.get("/grading-metrics-report-details")
def grading_metrics_report_details(
    assignment_no: int = Query(default=1, ge=1, le=3),
    group_by: Literal["semester", "dataset", "use_case"] = Query(default="dataset"),
    groups: list[str] | None = Query(default=None),
    format: Literal["json", "csv"] = Query(default="json"),
    db: Session = Depends(db_dep),
):
    details = _collect_grading_metric_details(db, assignment_no, group_by, groups)

    if format == "json":
        return details

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(
        [
            "group",
            "submission_id",
            "student_id",
            "student_name",
            "matriculation_id",
            "model_file",
            "grading_time_s",
        ]
    )
    for group in details:
        for row in group["rows"]:
            writer.writerow(
                [
                    row["group"],
                    row["submission_id"],
                    row["student_id"],
                    row["student_name"],
                    row["matriculation_id"],
                    row["model_file"],
                    row["grading_time_s"],
                ]
            )

    out.seek(0)
    filename = f"grading_metrics_details_assignment{assignment_no}_{group_by}.csv"
    return StreamingResponse(
        iter([out.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


def _collect_check_quality_metrics(
    db: Session,
    assignment_no: int,
    group_by: Literal["semester", "dataset", "use_case"],
    groups: list[str] | None,
) -> list[dict]:
    """Group IDS/BCF check quality (not just grading time) by semester/dataset/use case.

    Reads the ids_check/bcf_check fields persisted by run_submission_ids_check
    and get_bcf_auto_grade, so this only reflects submissions that have had
    at least one of those checks run through the API.
    """
    by_group: dict[str, dict] = {}

    for group_value, sub, _student, _evaluation in _grouped_submissions(db, assignment_no, group_by, groups):
        agg = by_group.setdefault(
            group_value,
            {
                "group": group_value,
                "ids_score_ratios": [],
                "ids_checks_run": 0,
                "bcf_match_ratios": [],
                "bcf_checks_run": 0,
            },
        )

        perf = viewer_perf(sub)
        ids_ratio = as_float(perf.get("last_ids_check_score_ratio"))
        if ids_ratio is not None:
            agg["ids_score_ratios"].append(ids_ratio)
            agg["ids_checks_run"] += int(perf.get("ids_check_count") or 1)

        bcf_ratio = as_float(perf.get("last_bcf_check_match_ratio"))
        if bcf_ratio is not None:
            agg["bcf_match_ratios"].append(bcf_ratio)
            agg["bcf_checks_run"] += int(perf.get("bcf_check_count") or 1)

    output: list[dict] = []
    for group in sorted(by_group.keys()):
        agg = by_group[group]
        ids_stats = stats_from_values(agg["ids_score_ratios"], digits=4)
        bcf_stats = stats_from_values(agg["bcf_match_ratios"], digits=4)
        output.append(
            {
                "group": agg["group"],
                "ids_checks_run": agg["ids_checks_run"],
                "ids_submissions_checked": ids_stats["count"],
                "ids_score_ratio_mean": ids_stats["mean"],
                "ids_score_ratio_median": ids_stats["median"],
                "ids_score_ratio_p95": ids_stats["p95"],
                "bcf_checks_run": agg["bcf_checks_run"],
                "bcf_submissions_checked": bcf_stats["count"],
                "bcf_match_ratio_mean": bcf_stats["mean"],
                "bcf_match_ratio_median": bcf_stats["median"],
                "bcf_match_ratio_p95": bcf_stats["p95"],
            }
        )

    return output


@router.get("/check-quality-report")
def check_quality_report(
    assignment_no: int = Query(default=1, ge=1, le=3),
    group_by: Literal["semester", "dataset", "use_case"] = Query(default="dataset"),
    groups: list[str] | None = Query(default=None),
    format: Literal["json", "csv"] = Query(default="json"),
    db: Session = Depends(db_dep),
):
    """IDS/BCF automated-check quality (score ratio, GUID match ratio) by group.

    Complements /grading-quality-report (which reports the human/auto rubric
    total_score) with the finer-grained pass-rate data already computed by
    the IDS and BCF checkers, so semesters/datasets can be compared on
    check-level accuracy too, not just overall score.
    """
    metrics = _collect_check_quality_metrics(db, assignment_no, group_by, groups)

    if format == "json":
        return metrics

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(
        [
            "group",
            "ids_checks_run",
            "ids_submissions_checked",
            "ids_score_ratio_mean",
            "ids_score_ratio_median",
            "ids_score_ratio_p95",
            "bcf_checks_run",
            "bcf_submissions_checked",
            "bcf_match_ratio_mean",
            "bcf_match_ratio_median",
            "bcf_match_ratio_p95",
        ]
    )
    for row in metrics:
        writer.writerow([row[key] for key in [
            "group", "ids_checks_run", "ids_submissions_checked",
            "ids_score_ratio_mean", "ids_score_ratio_median", "ids_score_ratio_p95",
            "bcf_checks_run", "bcf_submissions_checked",
            "bcf_match_ratio_mean", "bcf_match_ratio_median", "bcf_match_ratio_p95",
        ]])

    out.seek(0)
    filename = f"check_quality_assignment{assignment_no}_{group_by}.csv"
    return StreamingResponse(
        iter([out.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@router.get("/metric-events")
def list_metric_events(
    batch_tag: str | None = Query(default=None),
    submission_id: int | None = Query(default=None),
    kind: str | None = Query(default=None),
    outcome: str | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=2000),
    db: Session = Depends(db_dep),
):
    """Look up raw metric events, e.g. to check a bulk run's outcome after the
    triggering request already returned (see auto_grade_all_ifc's batch_tag).
    """
    query = db.query(models.SubmissionMetricEvent)
    if batch_tag:
        query = query.filter(models.SubmissionMetricEvent.batch_tag == batch_tag)
    if submission_id:
        query = query.filter(models.SubmissionMetricEvent.submission_id == submission_id)
    if kind:
        query = query.filter(models.SubmissionMetricEvent.kind == kind)
    if outcome:
        query = query.filter(models.SubmissionMetricEvent.outcome == outcome)

    rows = (
        query.order_by(models.SubmissionMetricEvent.created_at.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": e.id,
            "submission_id": e.submission_id,
            "kind": e.kind,
            "outcome": e.outcome,
            "elapsed_s": e.elapsed_s,
            "file_size_bytes": e.file_size_bytes,
            "result_size_bytes": e.result_size_bytes,
            "rss_delta_mb": e.rss_delta_mb,
            "error": e.error,
            "batch_tag": e.batch_tag,
            "extra": e.extra,
            "created_at": e.created_at.isoformat(timespec="seconds") + "Z",
        }
        for e in rows
    ]


@router.get("/submissions/{submission_id}/bcf-topics")
def get_bcf_topics(submission_id: int, db: Session = Depends(db_dep)):
    """Extract and return all BCF topics from the submission's BCF zip."""
    sub = _get_submission(submission_id, db)
    bcf_path = _require_bcf(sub)
    try:
        return extract_bcf_topics(bcf_path)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"BCF extraction failed: {exc}") from exc


# Maps BCF topic title → frontend score key for the GUID sub-criterion
_TITLE_TO_SCORE_KEY: dict[str, str] = {
    "Space Accessibility Check": "space_access_guid",
    "Wrong Property Set Check": "property_set_guid",
    "Door Clearance Check": "door_clearance_guid",
    "Window Area Ratio Check": "window_ratio_guid",
    "Space Area Check": "space_area_guid",
}


def _bcf_auto_grade_for_submission(db: Session, sub: models.Submission, bcf_path: str) -> dict:
    """
    Compare BCF topic GUIDs against the expected GUIDs from the uploaded
    identification CSV and return auto-grade scores for the five GUID checks.

    Returns a dict like::

        {
          "door_clearance_guid": 1,
          "space_access_guid": 1,
          "window_ratio_guid": 0,
          "space_area_guid": 0,
          "property_set_guid": 1,
          "missing_identification": false,
          "details": { "Door Clearance Check": {"expected": "...", "found": true}, ... }
        }

    Records a metric event but does not commit — callers own the transaction.
    """
    # Resolve the student's email (normalised to lowercase)
    student = db.query(models.Student).filter(models.Student.id == sub.student_id).first()
    if not student or not student.email:
        raise HTTPException(status_code=404, detail="Student or student email not found")

    email_key = student.email.strip().lower()

    # Look up the identification row for this student
    id_row = (
        db.query(models.IdentificationRow)
        .filter(models.IdentificationRow.guid == email_key)
        .first()
    )
    if not id_row:
        return {
            **{v: 0 for v in _TITLE_TO_SCORE_KEY.values()},
            "missing_identification": True,
            "details": {},
        }

    expected_guids: dict[str, str] = id_row.meta or {}

    # Extract BCF topics
    try:
        topics = extract_bcf_topics(bcf_path)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"BCF extraction failed: {exc}") from exc

    # Build a lookup: topic title → list of referenced GUIDs
    title_to_guids: dict[str, list[str]] = {}
    for topic in topics:
        title_to_guids[topic["title"]] = topic.get("ifc_guids", [])

    # Compare
    scores: dict[str, float] = {}
    details: dict[str, dict] = {}
    for check_name, score_key in _TITLE_TO_SCORE_KEY.items():
        expected = expected_guids.get(check_name, "")
        found_guids = title_to_guids.get(check_name, [])
        matched = bool(expected and expected in found_guids)
        scores[score_key] = 1 if matched else 0
        details[check_name] = {
            "expected_guid": expected or None,
            "found_guids": found_guids,
            "matched": matched,
        }

    matched_count = sum(1 for d in details.values() if d["matched"])
    total_checks = len(_TITLE_TO_SCORE_KEY)
    match_ratio = round(matched_count / total_checks, 4) if total_checks else 0.0

    meta = dict(sub.index_meta or {})
    perf = dict(meta.get("viewer_performance") or {})
    perf["bcf_check_count"] = int(perf.get("bcf_check_count") or 0) + 1
    perf["last_bcf_check_matched"] = matched_count
    perf["last_bcf_check_total"] = total_checks
    perf["last_bcf_check_match_ratio"] = match_ratio
    perf["last_bcf_check_at"] = now_utc_iso()
    meta["viewer_performance"] = perf
    sub.index_meta = meta

    record_metric_event(
        db, sub, kind="bcf_check", outcome="success",
        extra={"matched_count": matched_count, "total_checks": total_checks, "match_ratio": match_ratio},
    )

    return {**scores, "missing_identification": False, "details": details}


@router.get("/submissions/{submission_id}/bcf-auto-grade")
def get_bcf_auto_grade(submission_id: int, db: Session = Depends(db_dep)):
    sub = _get_submission(submission_id, db)
    bcf_path = _require_bcf(sub)
    result = _bcf_auto_grade_for_submission(db, sub, bcf_path)
    db.commit()
    return result


@router.post("/submissions/{submission_id}/parameter-check")
def run_parameter_check(
    submission_id: int,
    body: ParameterCheckRequest,
    db: Session = Depends(db_dep),
):
    """Check whether IFC elements of specified types carry a named property.

    Send a JSON body:
    ```json
    {
      "param_name": "Construction Method",
      "element_types": ["IfcWall", "IfcBeam", "IfcColumn", "IfcSlab"]
    }
    ```
    `element_types` is optional and defaults to walls, beams, columns and slabs.
    """
    sub = _get_submission(submission_id, db)
    ifc_path = _require_ifc(sub)
    try:
        return check_parameter_on_elements(
            ifc_path,
            param_name=body.param_name,
            element_types=body.element_types,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Parameter check failed: {exc}") from exc


@router.post("/submissions/{submission_id}/ids-check")
def run_submission_ids_check(
    submission_id: int,
    body: IdsCheckRequest,
    db: Session = Depends(db_dep),
):
    """Run an uploaded IDS file against a submission IFC using IfcTester."""
    sub = _get_submission(submission_id, db)
    ifc_path = _require_ifc(sub)
    ids_file = db.get(models.IdsFile, body.idsFileId)
    if not ids_file:
        raise HTTPException(status_code=404, detail="IDS file not found")
    try:
        with measure_resources() as usage:
            result = run_ids_check(
                ifc_path=ifc_path,
                ids_path=ids_file.stored_path,
                scoring_mode=body.scoringMode,  # type: ignore[arg-type]
            )
    except Exception as exc:
        record_metric_event(
            db, sub, kind="ids_check", outcome="failure",
            error=str(exc), extra={"ids_file_id": body.idsFileId},
        )
        db.commit()
        raise HTTPException(status_code=500, detail=f"IDS check failed: {exc}") from exc

    summary = result.get("summary", {})
    meta = dict(sub.index_meta or {})
    perf = dict(meta.get("viewer_performance") or {})
    perf["ids_check_count"] = int(perf.get("ids_check_count") or 0) + 1
    perf["last_ids_check_score_ratio"] = result.get("score_ratio")
    perf["last_ids_check_status"] = result.get("status")
    perf["last_ids_check_at"] = now_utc_iso()
    meta["viewer_performance"] = perf
    sub.index_meta = meta

    record_metric_event(
        db, sub, kind="ids_check", outcome="success",
        elapsed_s=usage.elapsed_s, rss_delta_mb=usage.rss_delta_mb,
        extra={
            "ids_file_id": body.idsFileId,
            "scoring_mode": body.scoringMode,
            "score_ratio": result.get("score_ratio"),
            "status": result.get("status"),
            "total_checks": summary.get("total_checks"),
            "total_checks_pass": summary.get("total_checks_pass"),
        },
    )
    db.commit()
    return result


@router.get("/submissions/{submission_id}/bcf-topics/{topic_id}/snapshot")
def get_bcf_snapshot(submission_id: int, topic_id: str, db: Session = Depends(db_dep)):
    """Return the snapshot image for a specific BCF topic."""
    sub = _get_submission(submission_id, db)
    bcf_path = _require_bcf(sub)

    # Sanitise topic_id to prevent path traversal
    safe_topic_id = Path(topic_id).name
    if not safe_topic_id or safe_topic_id != topic_id:
        raise HTTPException(status_code=400, detail="Invalid topic_id")

    tmpdir_obj = tempfile.TemporaryDirectory()
    try:
        bcf_file = Path(bcf_path)
        if zipfile.is_zipfile(bcf_file):
            with zipfile.ZipFile(bcf_file, "r") as zf:
                zf.extractall(tmpdir_obj.name)

            topic_dir = Path(tmpdir_obj.name) / safe_topic_id
            if not topic_dir.is_dir():
                matches = [
                    p
                    for p in Path(tmpdir_obj.name).rglob(safe_topic_id)
                    if p.is_dir() and (p / "markup.bcf").exists()
                ]
                if not matches:
                    raise HTTPException(status_code=404, detail="BCF topic not found")
                topic_dir = matches[0]
        else:
            topic_dir = bcf_file.parent
            if safe_topic_id != bcf_file.stem:
                raise HTTPException(status_code=404, detail="BCF topic not found")

        markup_file = topic_dir / "markup.bcf"
        if not zipfile.is_zipfile(bcf_file) and bcf_file.name.lower().endswith(".bcf"):
            markup_file = bcf_file
        if not markup_file.exists():
            raise HTTPException(status_code=404, detail="markup.bcf not found")

        markup = minidom.parse(str(markup_file))
        snap_nodes = markup.getElementsByTagName("Snapshot")
        if not snap_nodes or not snap_nodes[0].childNodes:
            raise HTTPException(status_code=404, detail="No snapshot in this topic")

        snapshot_name = snap_nodes[0].childNodes[0].nodeValue or ""
        snapshot_path = topic_dir / snapshot_name
        if not snapshot_path.is_file():
            raise HTTPException(status_code=404, detail="Snapshot file not found in BCF zip")

        # Determine media type from extension
        ext = snapshot_path.suffix.lower()
        media_type = "image/png" if ext == ".png" else "image/jpeg" if ext in (".jpg", ".jpeg") else "image/png"

        # FileResponse will serve the file; the tmpdir cleanup happens via background
        from starlette.background import BackgroundTask
        return FileResponse(
            path=str(snapshot_path),
            media_type=media_type,
            background=BackgroundTask(tmpdir_obj.cleanup),
        )
    except HTTPException:
        tmpdir_obj.cleanup()
        raise
    except Exception as exc:
        tmpdir_obj.cleanup()
        raise HTTPException(status_code=500, detail=f"Snapshot extraction failed: {exc}") from exc
