from __future__ import annotations

import re
from pathlib import Path
from sqlalchemy.orm import Session

from app.db import models
from app.services.storage import extract_zip
from app.services.submission_metrics import update_submission_performance_meta


def _slugify_dataset_code(dataset_code: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", dataset_code.strip())
    cleaned = cleaned.strip("_")
    return cleaned or "dataset"


def _display_name_from_filename(filename: str) -> str:
    stem = Path(filename).stem
    normalized = re.sub(r"[_-]+", " ", stem).strip()
    return normalized or stem or "Research Submission"


def _next_unique_matriculation_id(db: Session, base: str) -> str:
    candidate = base
    suffix = 1
    while (
        db.query(models.Student)
        .filter(models.Student.matriculation_id == candidate)
        .first()
        is not None
    ):
        candidate = f"{base}-{suffix:02d}"
        suffix += 1
    return candidate


def import_research_ifc_zip(
    db: Session,
    zip_path: str,
    target_dir: str,
    assignment_no: int,
    dataset_code: str,
    semester: str | None,
    import_run_id: int | None,
    use_case_id: int | None = None,
) -> tuple[int, str]:
    """Import a research ZIP containing IFC files only.

    For each IFC in the ZIP, create a Student with an auto-generated
    matriculation_id and create/update the Submission entry.
    """
    zip_p = Path(zip_path)
    target = Path(target_dir)
    extract_zip(zip_p, target)

    ifc_files = sorted([p for p in target.rglob("*.ifc") if p.is_file()])
    if not ifc_files:
        return 0, "No IFC files found in ZIP"

    dataset_tag = _slugify_dataset_code(dataset_code)
    created = 0
    log_lines: list[str] = []

    for idx, ifc_file in enumerate(ifc_files, start=1):
        base_id = f"{dataset_tag}-{idx:04d}"
        matriculation_id = _next_unique_matriculation_id(db, base_id)
        display_name = _display_name_from_filename(ifc_file.name)

        student = models.Student(
            full_name=display_name,
            matriculation_id=matriculation_id,
            semester=semester,
            import_run_id=import_run_id,
            use_case_id=use_case_id,
        )
        db.add(student)
        db.flush()

        submission = (
            db.query(models.Submission)
            .filter(
                models.Submission.student_id == student.id,
                models.Submission.assignment_no == assignment_no,
            )
            .first()
        )
        if submission is None:
            submission = models.Submission(
                student_id=student.id,
                assignment_no=assignment_no,
                submission_id=matriculation_id,
            )
            db.add(submission)

        submission.original_archive_path = str(zip_p)
        submission.extracted_dir = str(ifc_file.parent)
        submission.ifc_path = str(ifc_file)
        meta = submission.index_meta if isinstance(submission.index_meta, dict) else {}
        meta["dataset_code"] = dataset_tag
        meta["research_upload"] = True
        submission.index_meta = meta

        update_submission_performance_meta(submission)

        created += 1
        log_lines.append(f"OK {matriculation_id}: {ifc_file.name}")

    db.commit()
    summary = (
        f"Imported {created} IFC files. "
        f"Auto-generated matriculation IDs with prefix '{dataset_tag}'."
    )
    return created, summary + "\n" + "\n".join(log_lines)
