from __future__ import annotations

import argparse
import asyncio
import csv
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.time import now_utc_iso
from app.db import models
from app.db.session import SessionLocal
from app.services.submission_metrics import (
    mark_submission_conversion_failure,
    record_metric_event,
    update_submission_performance_meta,
)
from app.services.xkt_converter import (
    get_or_convert_xkt_with_metrics,
    get_xkt_cache_path,
)


CSV_COLUMNS = [
    "submission_db_id",
    "assignment_no",
    "submission_id",
    "student",
    "matriculation_id",
    "ifc_path",
    "model_file",
    "status",
    "cache_hit",
    "elapsed_s",
    "error",
]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Synchronously measure IFC to XKT conversion times."
    )
    parser.add_argument("--assignment-no", type=int, required=True)
    parser.add_argument(
        "--out",
        default=None,
        help="CSV output path. Defaults to /data/xkt_conversion_times_assignment<N>.csv.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Delete each cached XKT before measuring, forcing real conversion times.",
    )
    return parser.parse_args()


async def measure(args: argparse.Namespace) -> Path:
    out_path = Path(
        args.out or f"/data/xkt_conversion_times_assignment{args.assignment_no}.csv"
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)

    batch_tag = f"measure-xkt-conversions:{now_utc_iso()}"
    print(f"batch_tag: {batch_tag}", flush=True)

    db = SessionLocal()
    try:
        submissions = (
            db.query(models.Submission)
            .join(models.Student, models.Submission.student_id == models.Student.id)
            .filter(
                models.Submission.assignment_no == args.assignment_no,
                models.Submission.ifc_path.isnot(None),
            )
            .order_by(models.Submission.id.asc())
            .all()
        )

        with out_path.open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=CSV_COLUMNS)
            writer.writeheader()
            handle.flush()

            for sub in submissions:
                student = sub.student
                ifc_path = Path(sub.ifc_path or "")
                started = time.perf_counter()
                status = "failed"
                cache_hit = ""
                elapsed_s = 0.0
                error = ""

                file_size = ifc_path.stat().st_size if ifc_path.is_file() else None
                try:
                    if not ifc_path.is_file():
                        raise RuntimeError("IFC file not found on disk")

                    if args.force:
                        get_xkt_cache_path(ifc_path).unlink(missing_ok=True)

                    result = await get_or_convert_xkt_with_metrics(ifc_path)
                    update_submission_performance_meta(sub, result)

                    status = "cache_hit" if result.cache_hit else "converted"
                    cache_hit = str(result.cache_hit).lower()
                    elapsed_s = result.elapsed_s

                    xkt_path = get_xkt_cache_path(ifc_path)
                    result_size = xkt_path.stat().st_size if xkt_path.is_file() else None
                    record_metric_event(
                        db, sub,
                        kind="xkt_cache_hit" if result.cache_hit else "xkt_conversion",
                        outcome="success", elapsed_s=elapsed_s,
                        file_size_bytes=file_size, result_size_bytes=result_size,
                        batch_tag=batch_tag,
                    )
                    db.commit()
                except Exception as exc:  # noqa: BLE001
                    db.rollback()
                    elapsed_s = time.perf_counter() - started
                    error = str(exc)
                    mark_submission_conversion_failure(sub, error, elapsed_s)
                    record_metric_event(
                        db, sub, kind="xkt_conversion", outcome="failure",
                        elapsed_s=elapsed_s, file_size_bytes=file_size, error=error,
                        batch_tag=batch_tag,
                    )
                    db.commit()

                writer.writerow(
                    {
                        "submission_db_id": sub.id,
                        "assignment_no": sub.assignment_no,
                        "submission_id": sub.submission_id or "",
                        "student": student.full_name if student else "",
                        "matriculation_id": (
                            student.matriculation_id if student and student.matriculation_id else ""
                        ),
                        "ifc_path": str(ifc_path),
                        "model_file": ifc_path.name,
                        "status": status,
                        "cache_hit": cache_hit,
                        "elapsed_s": round(elapsed_s, 3),
                        "error": error,
                    }
                )
                handle.flush()
                print(
                    f"{sub.id}: {ifc_path.name} -> {status} in {elapsed_s:.3f}s",
                    flush=True,
                )

    finally:
        db.close()

    return out_path


def main() -> None:
    args = parse_args()
    out_path = asyncio.run(measure(args))
    print(f"Wrote {out_path}", flush=True)


if __name__ == "__main__":
    main()
