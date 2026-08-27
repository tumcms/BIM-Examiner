from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db.session import SessionLocal
from app.services.metrics_reporting import collect_xkt_conversion_metrics


def _format_range(stats: dict, digits: int = 1) -> str:
    if stats["count"] == 0:
        return "-"
    return f"{stats['min']:.{digits}f}–{stats['max']:.{digits}f} MB"


def _format_total_seconds(total_s: float) -> str:
    mins = int(total_s // 60)
    secs = int(round(total_s - mins * 60))
    return f"{mins} min {secs} s"


def _format_mean_seconds(stats: dict) -> str:
    if stats["mean"] is None:
        return "-"
    return f"{stats['mean']:.0f} s"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Report IFC->XKT metrics by semester.")
    parser.add_argument("--assignment-no", type=int, default=1)
    parser.add_argument(
        "--group-by",
        choices=["semester", "dataset", "use_case"],
        default="dataset",
        help="How to group metrics columns.",
    )
    parser.add_argument(
        "--groups",
        nargs="*",
        default=None,
        help="Optional explicit group filter list, e.g. SS25 SS26",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Print machine-readable JSON instead of text table.",
    )
    return parser.parse_args()


def collect_metrics(assignment_no: int, group_by: str, groups: list[str] | None) -> list[dict]:
    """Thin wrapper around the shared aggregation used by the API too
    (GET /checker/xkt-conversion-report) so the CLI and the endpoint never
    silently compute different numbers from the same submissions."""
    db = SessionLocal()
    try:
        return collect_xkt_conversion_metrics(db, assignment_no, group_by, groups)  # type: ignore[arg-type]
    finally:
        db.close()


def main() -> None:
    args = parse_args()
    metrics = collect_metrics(args.assignment_no, args.group_by, args.groups)

    if args.json:
        print(json.dumps(metrics, indent=2))
        return

    if not metrics:
        print("No IFC submissions found for the selected filters.")
        return

    for m in metrics:
        print(f"\nGroup ({args.group_by}): {m['group']}")
        print(f"IFC files submitted: {m['ifc_files_submitted']}")
        print(
            f"Models converted: {m['models_converted']} "
            f"(failed: {m['models_failed']}, never attempted: {m['models_never_attempted']})"
        )
        print(f"File size range: {_format_range(m['file_size_mb'])}")
        print(f"Total conversion time: {_format_total_seconds(m['total_conversion_time_s'])}")
        print(f"Mean conversion time per model: {_format_mean_seconds(m['conversion_time_s'])}")
        if m["conversion_time_s"]["count"]:
            print(
                f"Median / p95 conversion time: "
                f"{m['conversion_time_s']['median']:.1f} s / {m['conversion_time_s']['p95']:.1f} s"
            )
        print(f"Cache hits on repeat loads: {m['cache_hits_repeat_loads']}")
        print(f"Cache warm-up entries queued: {m['cache_warmup_entries_queued']}")


if __name__ == "__main__":
    main()
