from __future__ import annotations

import csv
from io import TextIOWrapper
from sqlalchemy.orm import Session

from app.db import models


def import_moodle_grading_csv(
    db: Session,
    assignment_no: int,
    csv_path: str,
    semester: str | None = None,
    import_run_id: int | None = None,
    use_case_id: int | None = None,
) -> tuple[int, str]:
    """
    Skeleton: adapt this to your Moodle export columns.
    Goal: Upsert Students + create Submission row for each student+assignment.
    """
    created = 0
    log_lines: list[str] = []

    with open(csv_path, "rb") as f:
        reader = csv.DictReader(TextIOWrapper(f, encoding="utf-8-sig", newline=""))
        for row in reader:
            name = row.get("Full name") or row.get("Name") or row.get("full_name") or row.get("fullname")
            email = row.get("Email address") or row.get("Email") or row.get("email")
            matric = (
                row.get("matriculation-id")
                or row.get("ID number")
                or row.get("Matriculation")
                or row.get("matriculation_id")
            )
            submission_id = row.get("Submission ID") or row.get("submission_id") or row.get("Identifier")

            if not name:
                log_lines.append("Skipped row without name")
                continue

            student = None
            if matric:
                student = db.query(models.Student).filter(models.Student.matriculation_id == matric).first()
            if student is None and email:
                student = db.query(models.Student).filter(models.Student.email == email).first()

            if student is None:
                student = models.Student(
                    full_name=name,
                    email=email,
                    matriculation_id=matric,
                    semester=semester,
                    import_run_id=import_run_id,
                    use_case_id=use_case_id,
                )
                db.add(student)
                db.flush()
                created += 1
            else:
                if matric and not student.matriculation_id:
                    student.matriculation_id = matric
                if email and not student.email:
                    student.email = email

            sub = db.query(models.Submission).filter(
                models.Submission.student_id == student.id,
                models.Submission.assignment_no == assignment_no,
            ).first()

            if sub is None:
                sub = models.Submission(
                    student_id=student.id,
                    assignment_no=assignment_no,
                    submission_id=submission_id,
                )
                db.add(sub)
            elif submission_id and not sub.submission_id:
                sub.submission_id = submission_id

    db.commit()
    log_lines.append(f"Students created: {created}")
    return created, "\n".join(log_lines)
