from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from app.core.time import now_utc_iso
from app.db import models
from app.services.resource_metrics import ResourceUsage
from app.services.xkt_converter import XktConversionResult, get_xkt_cache_path


_SCHEMA_RE = re.compile(r"FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'", re.IGNORECASE)


def _round_seconds(value: float | None) -> float | None:
    if value is None:
        return None
    return round(float(value), 3)


def _round_mb(bytes_value: int | None) -> float | None:
    if bytes_value is None:
        return None
    return round(bytes_value / (1024 * 1024), 3)


def read_ifc_schema(ifc_path: Path) -> str | None:
    """Read the FILE_SCHEMA header without opening the full IFC model."""
    try:
        with ifc_path.open("rb") as handle:
            header = handle.read(1024 * 1024).decode("latin-1", errors="ignore")
    except OSError:
        return None

    match = _SCHEMA_RE.search(header)
    return match.group(1) if match else None


def update_submission_performance_meta(
    submission: models.Submission,
    xkt_result: XktConversionResult | None = None,
) -> dict[str, Any]:
    """
    Update Submission.index_meta with model/cache measurements.

    The metadata resets when the IFC path or mtime changes, so a replacement
    file gets a fresh first-conversion measurement.
    """
    if not submission.ifc_path:
        return submission.index_meta or {}

    ifc_path = Path(submission.ifc_path)
    if not ifc_path.is_file():
        return submission.index_meta or {}

    stat = ifc_path.stat()
    meta = dict(submission.index_meta or {})
    previous_perf = meta.get("viewer_performance")
    # Must copy, not alias: mutating the same dict object SQLAlchemy's
    # committed_state snapshot points to makes old == new at flush time
    # (both reference the same now-mutated object), so the ORM silently
    # skips the UPDATE for this column entirely.
    perf: dict[str, Any] = dict(previous_perf) if isinstance(previous_perf, dict) else {}

    source_path = str(ifc_path)
    source_mtime = stat.st_mtime
    if perf.get("source_path") != source_path or perf.get("source_mtime") != source_mtime:
        perf = {}

    perf.update(
        {
            "model_file": ifc_path.name,
            "source_path": source_path,
            "source_mtime": source_mtime,
            "file_size_bytes": stat.st_size,
            "file_size_mb": _round_mb(stat.st_size),
            "ifc_schema": read_ifc_schema(ifc_path),
        }
    )

    xkt_path = get_xkt_cache_path(ifc_path)
    if xkt_path.is_file() and xkt_path.stat().st_size > 0:
        xkt_size = xkt_path.stat().st_size
        perf["xkt_size_bytes"] = xkt_size
        perf["xkt_size_mb"] = _round_mb(xkt_size)
        if stat.st_size > 0:
            perf["size_reduction_percent"] = round(
                (1 - (xkt_size / stat.st_size)) * 100,
                1,
            )

    if xkt_result:
        elapsed_s = _round_seconds(xkt_result.elapsed_s)
        perf["xkt_request_count"] = int(perf.get("xkt_request_count") or 0) + 1
        perf["last_operation_s"] = elapsed_s
        perf["last_operation"] = "cache_hit" if xkt_result.cache_hit else "converted"
        perf["last_operation_at"] = now_utc_iso()
        perf["conversion_status"] = "success"
        perf.pop("last_error", None)
        if xkt_result.cache_hit:
            perf["cached_load_s"] = elapsed_s
            perf["last_cached_load_s"] = elapsed_s
            perf["cache_hit_count"] = int(perf.get("cache_hit_count") or 0) + 1
            perf["cache_hit_time_total_s"] = round(
                float(perf.get("cache_hit_time_total_s") or 0.0) + float(elapsed_s or 0.0),
                3,
            )
        else:
            if perf.get("first_conversion_s") is None:
                perf["first_conversion_s"] = elapsed_s
            perf["last_conversion_s"] = elapsed_s
            perf["conversion_count"] = int(perf.get("conversion_count") or 0) + 1
            perf["conversion_time_total_s"] = round(
                float(perf.get("conversion_time_total_s") or 0.0) + float(elapsed_s or 0.0),
                3,
            )
    elif "conversion_status" not in perf:
        perf["conversion_status"] = "never_attempted"

    meta["viewer_performance"] = perf
    submission.index_meta = meta
    return meta


def mark_submission_conversion_failure(
    submission: models.Submission,
    error_message: str,
    elapsed_s: float | None = None,
) -> dict[str, Any]:
    """Persist conversion failure metadata so reports can account for failed attempts."""
    meta = dict(submission.index_meta or {})
    perf = meta.get("viewer_performance")
    perf = dict(perf) if isinstance(perf, dict) else {}

    perf["xkt_request_count"] = int(perf.get("xkt_request_count") or 0) + 1
    perf["failed_count"] = int(perf.get("failed_count") or 0) + 1
    perf["last_operation"] = "failed"
    perf["last_operation_at"] = now_utc_iso()
    perf["last_error"] = str(error_message)
    perf["conversion_status"] = "failed"
    if elapsed_s is not None:
        perf["last_operation_s"] = _round_seconds(elapsed_s)

    meta["viewer_performance"] = perf
    submission.index_meta = meta
    return meta


def mark_submission_grading_meta(
    submission: models.Submission,
    elapsed_s: float,
    error: str | None = None,
    resource_usage: ResourceUsage | None = None,
) -> dict[str, Any]:
    """Persist IFC auto-grading duration into Submission.index_meta.

    Mirrors update_submission_performance_meta's conversion-time bookkeeping,
    stored alongside it in the same viewer_performance dict.
    """
    meta = dict(submission.index_meta or {})
    perf = meta.get("viewer_performance")
    perf = dict(perf) if isinstance(perf, dict) else {}

    rounded = _round_seconds(elapsed_s)
    perf["grading_time_s"] = rounded
    perf["grading_count"] = int(perf.get("grading_count") or 0) + 1
    perf["grading_time_total_s"] = round(
        float(perf.get("grading_time_total_s") or 0.0) + float(rounded or 0.0),
        3,
    )
    perf["last_graded_at"] = now_utc_iso()
    if resource_usage is not None and resource_usage.rss_delta_mb is not None:
        perf["last_grading_rss_delta_mb"] = resource_usage.rss_delta_mb
    if error:
        perf["last_grading_error"] = str(error)
    else:
        perf.pop("last_grading_error", None)

    meta["viewer_performance"] = perf
    submission.index_meta = meta
    return meta


def record_metric_event(
    db: Session,
    submission: models.Submission,
    *,
    kind: str,
    outcome: str,
    elapsed_s: float | None = None,
    file_size_bytes: int | None = None,
    result_size_bytes: int | None = None,
    rss_delta_mb: float | None = None,
    error: str | None = None,
    batch_tag: str | None = None,
    extra: dict[str, Any] | None = None,
) -> models.SubmissionMetricEvent:
    """Append an immutable measurement row for one operation on a submission.

    This is additive to the running-totals kept in `viewer_performance` —
    it exists so time-series/percentile analysis and bulk-operation outcomes
    (e.g. background XKT cache warmup) survive past the single "last value"
    that viewer_performance keeps. Caller is responsible for `db.commit()`.
    """
    event = models.SubmissionMetricEvent(
        submission_id=submission.id,
        kind=kind,
        outcome=outcome,
        elapsed_s=_round_seconds(elapsed_s),
        file_size_bytes=file_size_bytes,
        result_size_bytes=result_size_bytes,
        rss_delta_mb=rss_delta_mb,
        error=str(error) if error else None,
        batch_tag=batch_tag,
        extra=extra or {},
    )
    db.add(event)
    return event

