"""
Shared aggregation helpers for performance/quality reporting.

Both the API report endpoints (app/api/routes/checker.py) and the standalone
CLI script (scripts/xkt_metrics_report.py) group Submission rows by
semester/dataset/use case and summarize numeric fields (file size, conversion
time, grading time, ...). This module is the single place that logic lives,
so the two call sites can't silently drift apart as fields evolve.
"""

from __future__ import annotations

import statistics
from pathlib import Path
from typing import Any, Iterable, Literal

GroupBy = Literal["semester", "dataset", "use_case"]

CONVERSION_STATUS_SUCCESS = "success"
CONVERSION_STATUS_FAILED = "failed"
CONVERSION_STATUS_NEVER_ATTEMPTED = "never_attempted"


def as_float(value: Any) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    return None


def viewer_perf(submission: Any) -> dict[str, Any]:
    """Return submission.index_meta['viewer_performance'] as a dict, or {}."""
    meta = submission.index_meta if isinstance(submission.index_meta, dict) else {}
    perf = meta.get("viewer_performance")
    return perf if isinstance(perf, dict) else {}


def stats_from_values(values: Iterable[float], digits: int = 3) -> dict[str, float | int | None]:
    """Summarize a list of numeric samples.

    Returns count/min/max/mean/median/p95 so callers stop reporting a bare
    mean, which hides outliers on skewed data like conversion time (most
    files are fast, a handful of huge ones dominate the mean).
    """
    values = [v for v in values if v is not None]
    if not values:
        return {
            "count": 0,
            "min": None,
            "max": None,
            "mean": None,
            "median": None,
            "p95": None,
        }

    ordered = sorted(values)
    return {
        "count": len(ordered),
        "min": round(ordered[0], digits),
        "max": round(ordered[-1], digits),
        "mean": round(statistics.fmean(ordered), digits),
        "median": round(statistics.median(ordered), digits),
        "p95": round(_percentile(ordered, 0.95), digits),
    }


def _percentile(ordered_values: list[float], fraction: float) -> float:
    """Nearest-rank percentile over an already-sorted list."""
    if len(ordered_values) == 1:
        return ordered_values[0]
    index = fraction * (len(ordered_values) - 1)
    lower = int(index)
    upper = min(lower + 1, len(ordered_values) - 1)
    weight = index - lower
    return ordered_values[lower] + (ordered_values[upper] - ordered_values[lower]) * weight


def conversion_status_of(submission: Any, perf: dict[str, Any] | None = None) -> str:
    """Return 'success' | 'failed' | 'never_attempted' for a submission's XKT conversion.

    Prefers the explicit `conversion_status` field written deterministically by
    update_submission_performance_meta / mark_submission_conversion_failure.
    Falls back to inference (timing fields, cached xkt file on disk) for
    submissions recorded before that field existed, so old data keeps working.
    """
    perf = perf if perf is not None else viewer_perf(submission)

    status = perf.get("conversion_status")
    if status in (CONVERSION_STATUS_SUCCESS, CONVERSION_STATUS_FAILED, CONVERSION_STATUS_NEVER_ATTEMPTED):
        return status

    # Legacy fallback for rows written before conversion_status existed.
    if as_float(perf.get("first_conversion_s")) is not None:
        return CONVERSION_STATUS_SUCCESS
    if as_float(perf.get("cached_load_s")) is not None:
        return CONVERSION_STATUS_SUCCESS
    if as_float(perf.get("xkt_size_mb")) is not None:
        return CONVERSION_STATUS_SUCCESS
    if perf.get("last_error"):
        return CONVERSION_STATUS_FAILED

    ifc_path = getattr(submission, "ifc_path", None)
    if ifc_path:
        from app.services.xkt_converter import get_xkt_cache_path

        path = Path(ifc_path)
        if path.is_file():
            xkt_path = get_xkt_cache_path(path)
            if xkt_path.is_file() and xkt_path.stat().st_size > 0:
                return CONVERSION_STATUS_SUCCESS

    return CONVERSION_STATUS_NEVER_ATTEMPTED


def file_size_mb(submission: Any, perf: dict[str, Any] | None = None) -> float | None:
    perf = perf if perf is not None else viewer_perf(submission)
    size_mb = as_float(perf.get("file_size_mb"))
    if size_mb is not None:
        return size_mb
    ifc_path = getattr(submission, "ifc_path", None)
    if ifc_path:
        path = Path(ifc_path)
        if path.is_file():
            return path.stat().st_size / (1024 * 1024)
    return None


def group_value_for(
    submission: Any,
    student: Any,
    group_by: GroupBy,
    use_case_names: dict[int, str] | None = None,
) -> str:
    """Return the group label ('(none)' when absent) for a submission row."""
    if group_by == "dataset":
        meta = submission.index_meta if isinstance(submission.index_meta, dict) else {}
        return str(meta.get("dataset_code") or "(none)").strip() or "(none)"
    if group_by == "use_case":
        use_case_names = use_case_names or {}
        return use_case_names.get(getattr(student, "use_case_id", None), "(none)")
    return (getattr(student, "semester", None) or "(none)").strip() or "(none)"


def collect_xkt_conversion_metrics(
    db: Any,
    assignment_no: int,
    group_by: GroupBy,
    groups: list[str] | None,
) -> list[dict[str, Any]]:
    """Group submissions by semester/dataset/use case and summarize IFC->XKT
    conversion performance (file size, conversion time, cache reuse).

    This is the single source of truth for that aggregation — both
    GET /checker/xkt-conversion-report and scripts/xkt_metrics_report.py call
    it, so the two no longer compute slightly different numbers from the
    same underlying data.
    """
    from app.db import models  # local import: avoid a hard dependency for callers that don't need the ORM

    query = (
        db.query(models.Submission, models.Student)
        .join(models.Student, models.Submission.student_id == models.Student.id)
        .filter(models.Submission.assignment_no == assignment_no)
        .filter(models.Submission.ifc_path.isnot(None))
    )

    use_case_names: dict[int, str] = {}
    if group_by == "use_case":
        use_case_names = {uc.id: uc.name for uc in db.query(models.UseCase.id, models.UseCase.name)}

    by_group: dict[str, dict[str, Any]] = {}
    for sub, student in query.all():
        if not sub.ifc_path or not Path(sub.ifc_path).is_file():
            continue

        group_value = group_value_for(sub, student, group_by, use_case_names)
        if groups and group_value not in groups:
            continue

        agg = by_group.setdefault(
            group_value,
            {
                "group": group_value,
                "ifc_files_submitted": 0,
                "models_converted": 0,
                "models_failed": 0,
                "models_never_attempted": 0,
                "file_sizes_mb": [],
                "conversion_times_s": [],
                "size_reductions_pct": [],
                "cache_hits_repeat_loads": 0,
            },
        )

        agg["ifc_files_submitted"] += 1
        perf = viewer_perf(sub)

        size_mb = file_size_mb(sub, perf)
        if size_mb is not None:
            agg["file_sizes_mb"].append(size_mb)

        status = conversion_status_of(sub, perf)
        if status == CONVERSION_STATUS_SUCCESS:
            agg["models_converted"] += 1
        elif status == CONVERSION_STATUS_FAILED:
            agg["models_failed"] += 1
        else:
            agg["models_never_attempted"] += 1

        # Prefer the cumulative total (a submission re-converted more than
        # once contributes its full time spent), falling back to the first
        # conversion for older rows recorded before conversion_time_total_s
        # existed. Matches both prior implementations this consolidates.
        conv_s = as_float(perf.get("conversion_time_total_s"))
        if conv_s is None:
            conv_s = as_float(perf.get("first_conversion_s"))
        if conv_s is not None:
            agg["conversion_times_s"].append(conv_s)

        reduction = as_float(perf.get("size_reduction_percent"))
        if reduction is not None:
            agg["size_reductions_pct"].append(reduction)

        cache_hit_count = int(perf.get("cache_hit_count") or 0)
        if cache_hit_count > 0:
            agg["cache_hits_repeat_loads"] += cache_hit_count
        elif as_float(perf.get("cached_load_s")) is not None:
            agg["cache_hits_repeat_loads"] += 1

    output: list[dict[str, Any]] = []
    for group in sorted(by_group.keys()):
        agg = by_group[group]
        file_size_stats = stats_from_values(agg["file_sizes_mb"])
        conversion_stats = stats_from_values(agg["conversion_times_s"])
        reduction_stats = stats_from_values(agg["size_reductions_pct"], digits=1)
        output.append(
            {
                "group": agg["group"],
                "ifc_files_submitted": agg["ifc_files_submitted"],
                "models_converted": agg["models_converted"],
                "models_failed": agg["models_failed"],
                "models_never_attempted": agg["models_never_attempted"],
                "file_size_mb": file_size_stats,
                "conversion_time_s": conversion_stats,
                "total_conversion_time_s": round(sum(agg["conversion_times_s"]), 3),
                "size_reduction_percent": reduction_stats,
                "cache_hits_repeat_loads": agg["cache_hits_repeat_loads"],
                "cache_warmup_entries_queued": max(
                    0, agg["ifc_files_submitted"] - agg["cache_hits_repeat_loads"]
                ),
            }
        )

    return output
