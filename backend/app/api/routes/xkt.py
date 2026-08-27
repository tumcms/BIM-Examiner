"""
XKT management routes.

POST /xkt/convert-all
    Queues a background conversion of every submission IFC that does not yet
    have a valid cached XKT.  Returns immediately with the number of jobs
    enqueued so the caller does not have to wait.
"""

from __future__ import annotations

import asyncio
import csv
import io
import logging
import re
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import db_dep
from app.core.time import now_utc_iso
from app.db import models
from app.db.session import SessionLocal
from app.services.metrics_reporting import (
    as_float,
    collect_xkt_conversion_metrics,
    group_value_for,
    viewer_perf,
)
from app.services.submission_metrics import (
    mark_submission_conversion_failure,
    record_metric_event,
    update_submission_performance_meta,
)
from app.services.xkt_converter import get_or_convert_xkt_with_metrics

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/xkt", tags=["xkt"])


def _sanitize_dataset_code(dataset_code: str | None) -> str | None:
    if not dataset_code:
        return None
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", dataset_code.strip())
    cleaned = cleaned.strip("_")
    return cleaned or None


def _collect_xkt_metrics(
    db: Session,
    assignment_no: int,
    group_by: Literal["semester", "dataset", "use_case"],
    groups: list[str] | None,
) -> list[dict]:
    """Adapts the shared conversion-metrics aggregation to this endpoint's
    established response shape (field names the frontend already depends on),
    while additively exposing the median/p95/failure-breakdown fields that
    aggregation now also computes.

    The aggregation itself lives in app.services.metrics_reporting so this
    endpoint, GET /checker/grading-metrics-report's XKT-adjacent data, and
    scripts/xkt_metrics_report.py all read the same numbers off the same
    submissions — no more three slightly different "successfully converted"
    definitions.
    """
    rows = collect_xkt_conversion_metrics(db, assignment_no, group_by, groups)

    output: list[dict] = []
    for r in rows:
        fs = r["file_size_mb"]
        ct = r["conversion_time_s"]
        output.append(
            {
                "group": r["group"],
                "ifc_files_submitted": r["ifc_files_submitted"],
                "models_successfully_converted": r["models_converted"],
                "file_size_range_mb": {"min": fs["min"], "max": fs["max"]},
                "total_conversion_time_s": r["total_conversion_time_s"],
                "mean_conversion_time_per_model_s": ct["mean"],
                "cache_hits_on_repeat_loads": r["cache_hits_repeat_loads"],
                "cache_warm_up_entries_queued": r["cache_warmup_entries_queued"],
                # Additive fields: existing consumers of the established
                # shape above are unaffected, new ones can use these.
                "models_failed": r["models_failed"],
                "models_never_attempted": r["models_never_attempted"],
                "median_conversion_time_per_model_s": ct["median"],
                "p95_conversion_time_per_model_s": ct["p95"],
                "size_reduction_percent_mean": r["size_reduction_percent"]["mean"],
            }
        )

    return output


def _collect_xkt_metric_details(
    db: Session,
    assignment_no: int,
    group_by: Literal["semester", "dataset", "use_case"],
    groups: list[str] | None,
) -> list[dict]:
    query = (
        db.query(models.Submission, models.Student)
        .join(models.Student, models.Submission.student_id == models.Student.id)
        .filter(models.Submission.assignment_no == assignment_no)
        .filter(models.Submission.ifc_path.isnot(None))
        .order_by(models.Student.full_name.asc(), models.Submission.id.asc())
    )

    rows = query.all()
    use_case_names = {uc.id: uc.name for uc in db.query(models.UseCase.id, models.UseCase.name)}
    by_group: dict[str, list[dict]] = {}

    for sub, student in rows:
        if not sub.ifc_path:
            continue
        ifc_path = Path(sub.ifc_path)
        if not ifc_path.is_file():
            continue

        group_value = group_value_for(sub, student, group_by, use_case_names)

        if groups and group_value not in groups:
            continue

        perf = viewer_perf(sub)
        ifc_size_mb = as_float(perf.get("file_size_mb"))
        if ifc_size_mb is None:
            ifc_size_mb = round(ifc_path.stat().st_size / (1024 * 1024), 3)

        xkt_size_mb = as_float(perf.get("xkt_size_mb"))
        conversion_time_s = as_float(perf.get("last_conversion_s"))
        if conversion_time_s is None:
            conversion_time_s = as_float(perf.get("first_conversion_s"))
        if conversion_time_s is None:
            conversion_time_s = as_float(perf.get("cached_load_s"))
        if conversion_time_s is None:
            conversion_time_s = as_float(perf.get("last_operation_s"))

        by_group.setdefault(group_value, []).append(
            {
                "group": group_value,
                "submission_id": sub.id,
                "student_id": student.id,
                "student_name": student.full_name,
                "matriculation_id": student.matriculation_id,
                "model_file": ifc_path.name,
                "ifc_size_mb": round(ifc_size_mb, 3) if ifc_size_mb is not None else None,
                "xkt_size_mb": round(xkt_size_mb, 3) if xkt_size_mb is not None else None,
                "conversion_time_s": round(conversion_time_s, 3) if conversion_time_s is not None else None,
            }
        )

    return [
        {"group": group, "rows": by_group[group]}
        for group in sorted(by_group.keys())
    ]


async def _convert_all_task(submission_ids: list[int], batch_tag: str) -> None:
    """Convert every submission IFC sequentially, logging and storing results."""
    ok = 0
    fail = 0
    db = SessionLocal()
    try:
        for submission_id in submission_ids:
            sub = db.query(models.Submission).filter(models.Submission.id == submission_id).first()
            if not sub or not sub.ifc_path:
                fail += 1
                logger.warning("XKT conversion skipped for missing submission %s", submission_id)
                continue

            path = Path(sub.ifc_path)
            file_size = path.stat().st_size if path.is_file() else None
            try:
                result = await get_or_convert_xkt_with_metrics(path)
                update_submission_performance_meta(sub, result)
                record_metric_event(
                    db, sub,
                    kind="xkt_cache_hit" if result.cache_hit else "xkt_conversion",
                    outcome="success", elapsed_s=result.elapsed_s,
                    file_size_bytes=file_size, batch_tag=batch_tag,
                )
                db.commit()
                ok += 1
                logger.info("XKT ready: %s", path)
            except Exception as exc:  # noqa: BLE001
                db.rollback()
                mark_submission_conversion_failure(sub, str(exc))
                record_metric_event(
                    db, sub, kind="xkt_conversion", outcome="failure",
                    file_size_bytes=file_size, error=str(exc), batch_tag=batch_tag,
                )
                db.commit()
                fail += 1
                logger.warning("XKT conversion failed for %s: %s", path, exc)
    finally:
        db.close()

    logger.info("Bulk XKT conversion finished (batch=%s) — ok=%d, failed=%d", batch_tag, ok, fail)


def _run_convert_all_task(submission_ids: list[int], batch_tag: str) -> None:
    """Run the async converter task from FastAPI background workers."""
    asyncio.run(_convert_all_task(submission_ids, batch_tag))


@router.post("/convert-all")
async def convert_all_xkt(
    background_tasks: BackgroundTasks,
    use_case_id: int | None = Query(default=None, description="Restrict to submissions belonging to this use case"),
    assignment_no: int | None = Query(default=None, description="Filter by assignment number"),
    dataset_code: str | None = Query(default=None, description="Filter by research dataset code"),
    db: Session = Depends(db_dep),
) -> dict:
    """
    Start background XKT conversion for all submissions that have an IFC file.

    Returns immediately with the count of jobs enqueued.  Track progress in
    the server logs (INFO level).
    """
    query = db.query(models.Submission).filter(models.Submission.ifc_path.isnot(None))
    if use_case_id is not None:
        query = query.join(models.Student, models.Submission.student_id == models.Student.id).filter(
            models.Student.use_case_id == use_case_id
        )
    if assignment_no is not None:
        query = query.filter(models.Submission.assignment_no == assignment_no)

    submissions = query.all()
    dataset_tag = _sanitize_dataset_code(dataset_code)
    if dataset_tag:
        submissions = [
            s
            for s in submissions
            if isinstance(s.index_meta, dict) and s.index_meta.get("dataset_code") == dataset_tag
        ]

    # Only queue submissions whose IFC actually exists on disk
    submission_ids = [s.id for s in submissions if s.ifc_path and Path(s.ifc_path).is_file()]

    if not submission_ids:
        if dataset_tag:
            return {
                "enqueued": 0,
                "status": "nothing_to_convert",
                "message": f"No IFC files found for dataset '{dataset_tag}'.",
            }
        return {"enqueued": 0, "status": "nothing_to_convert"}

    batch_tag = f"convert-all:{now_utc_iso()}"
    background_tasks.add_task(_run_convert_all_task, submission_ids, batch_tag)

    return {
        "enqueued": len(submission_ids),
        "status": "converting",
        "batch_tag": batch_tag,
        "message": (
            f"Preparing {len(submission_ids)} IFC file(s) as XKT in the background"
            + (f" for dataset '{dataset_tag}'." if dataset_tag else ".")
        ),
    }


@router.get("/metrics-report")
def xkt_metrics_report(
    assignment_no: int = Query(default=1, ge=1, le=3),
    group_by: Literal["semester", "dataset", "use_case"] = Query(default="dataset"),
    groups: list[str] | None = Query(default=None),
    format: Literal["json", "csv"] = Query(default="json"),
    db: Session = Depends(db_dep),
):
    metrics = _collect_xkt_metrics(db, assignment_no, group_by, groups)

    if format == "json":
        return metrics

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(
        [
            "group",
            "ifc_files_submitted",
            "models_successfully_converted",
            "models_failed",
            "models_never_attempted",
            "file_size_min_mb",
            "file_size_max_mb",
            "total_conversion_time_s",
            "mean_conversion_time_per_model_s",
            "median_conversion_time_per_model_s",
            "p95_conversion_time_per_model_s",
            "size_reduction_percent_mean",
            "cache_hits_on_repeat_loads",
            "cache_warm_up_entries_queued",
        ]
    )
    for row in metrics:
        writer.writerow(
            [
                row["group"],
                row["ifc_files_submitted"],
                row["models_successfully_converted"],
                row["models_failed"],
                row["models_never_attempted"],
                row["file_size_range_mb"]["min"],
                row["file_size_range_mb"]["max"],
                row["total_conversion_time_s"],
                row["mean_conversion_time_per_model_s"],
                row["median_conversion_time_per_model_s"],
                row["p95_conversion_time_per_model_s"],
                row["size_reduction_percent_mean"],
                row["cache_hits_on_repeat_loads"],
                row["cache_warm_up_entries_queued"],
            ]
        )

    out.seek(0)
    filename = f"xkt_metrics_assignment{assignment_no}_{group_by}.csv"
    return StreamingResponse(
        iter([out.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@router.get("/metrics-report-details")
def xkt_metrics_report_details(
    assignment_no: int = Query(default=1, ge=1, le=3),
    group_by: Literal["semester", "dataset", "use_case"] = Query(default="dataset"),
    groups: list[str] | None = Query(default=None),
    format: Literal["json", "csv"] = Query(default="json"),
    db: Session = Depends(db_dep),
):
    details = _collect_xkt_metric_details(db, assignment_no, group_by, groups)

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
            "ifc_size_mb",
            "xkt_size_mb",
            "conversion_time_s",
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
                    row["ifc_size_mb"],
                    row["xkt_size_mb"],
                    row["conversion_time_s"],
                ]
            )

    out.seek(0)
    filename = f"xkt_metrics_details_assignment{assignment_no}_{group_by}.csv"
    return StreamingResponse(
        iter([out.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )
