from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.api.deps import db_dep
from app.db import models
from app.schemas.student import StudentOut
from app.schemas.submission import SubmissionOut
from app.services.submission_metrics import (
    mark_submission_conversion_failure,
    update_submission_performance_meta,
)
from app.services.xkt_converter import get_or_convert_xkt_with_metrics

router = APIRouter(prefix="/students", tags=["students"])


@router.get("", response_model=list[StudentOut])
def list_students(
    q: str | None = Query(default=None),
    semester: str | None = Query(default=None),
    has_submission_for: int | None = Query(default=None),
    use_case_id: int | None = Query(default=None),
    db: Session = Depends(db_dep),
):
    query = db.query(models.Student)
    if q:
        like = f"%{q}%"
        query = query.filter(
            (models.Student.full_name.ilike(like))
            | (models.Student.email.ilike(like))
            | (models.Student.matriculation_id.ilike(like))
        )
    if semester:
        query = query.filter(models.Student.semester == semester)
    if use_case_id is not None:
        query = query.filter(models.Student.use_case_id == use_case_id)
    if has_submission_for is not None:
        sub_ids = (
            db.query(models.Submission.student_id)
            .filter(models.Submission.assignment_no == has_submission_for)
            .subquery()
        )
        query = query.filter(models.Student.id.in_(sub_ids))
    return query.order_by(models.Student.full_name.asc()).all()


@router.get("/semesters", response_model=list[str])
def list_semesters(db: Session = Depends(db_dep)):
    """Return the distinct non-null semesters present in the students table."""
    rows = (
        db.query(models.Student.semester)
        .filter(models.Student.semester.isnot(None))
        .distinct()
        .order_by(models.Student.semester.asc())
        .all()
    )
    return [r[0] for r in rows]


@router.delete("", status_code=200)
def delete_students_bulk(
    semester: str = Query(...),
    db: Session = Depends(db_dep),
):
    """Delete all students (and their submissions/evaluations) for a given semester."""
    result = db.query(models.Student).filter(models.Student.semester == semester).all()
    count = len(result)
    for s in result:
        db.delete(s)
    db.commit()
    return {"deleted": count}


@router.delete("/{student_id}", status_code=204)
def delete_student(student_id: int, db: Session = Depends(db_dep)):
    s = db.query(models.Student).filter(models.Student.id == student_id).first()
    if not s:
        raise HTTPException(status_code=404, detail="Student not found")
    db.delete(s)
    db.commit()


@router.get("/{student_id}", response_model=StudentOut)
def get_student(student_id: int, db: Session = Depends(db_dep)):
    s = db.query(models.Student).filter(models.Student.id == student_id).first()
    if not s:
        raise HTTPException(status_code=404, detail="Student not found")
    return s


@router.get("/{student_id}/submissions", response_model=list[SubmissionOut])
def get_student_submissions(student_id: int, db: Session = Depends(db_dep)):
    return (
        db.query(models.Submission)
        .filter(models.Submission.student_id == student_id)
        .order_by(models.Submission.assignment_no.asc())
        .all()
    )


@router.get("/{student_id}/submissions/{submission_id}/bcf")
def download_submission_bcf(student_id: int, submission_id: int, db: Session = Depends(db_dep)):
    sub = (
        db.query(models.Submission)
        .filter(
            models.Submission.id == submission_id,
            models.Submission.student_id == student_id,
        )
        .first()
    )
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found")
    if not sub.bcfzip_path:
        raise HTTPException(status_code=404, detail="No BCF file for this submission")
    path = Path(sub.bcfzip_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="BCF file not found on disk")
    return FileResponse(
        path=str(path),
        media_type="application/octet-stream",
        filename=path.name,
    )


@router.get("/{student_id}/submissions/{submission_id}/ifc")
def download_submission_ifc(student_id: int, submission_id: int, db: Session = Depends(db_dep)):
    sub = (
        db.query(models.Submission)
        .filter(
            models.Submission.id == submission_id,
            models.Submission.student_id == student_id,
        )
        .first()
    )
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found")
    if not sub.ifc_path:
        raise HTTPException(status_code=404, detail="No IFC file for this submission")
    path = Path(sub.ifc_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="IFC file not found on disk")
    return FileResponse(
        path=str(path),
        media_type="application/octet-stream",
        filename=path.name,
    )


@router.get("/{student_id}/submissions/{submission_id}/rendering/{kind}")
def download_submission_rendering(
    student_id: int,
    submission_id: int,
    kind: Literal["interior", "exterior", "overview"],
    db: Session = Depends(db_dep),
):
    sub = (
        db.query(models.Submission)
        .filter(
            models.Submission.id == submission_id,
            models.Submission.student_id == student_id,
        )
        .first()
    )
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found")

    render_path = {
        "interior": sub.render_interior_path,
        "exterior": sub.render_exterior_path,
        "overview": sub.render_overview_path,
    }[kind]
    if not render_path:
        raise HTTPException(status_code=404, detail=f"No {kind} rendering for this submission")
    path = Path(render_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"{kind.capitalize()} rendering not found on disk")
    return FileResponse(
        path=str(path),
        media_type="image/jpeg",
        filename=path.name,
    )


@router.get("/{student_id}/submissions/{submission_id}/xkt")
async def download_submission_xkt(
    student_id: int, submission_id: int, db: Session = Depends(db_dep)
):
    """
    Return an XKT (xeokit binary) version of the submission's IFC file.
    Converted on first request and cached; subsequent requests are served
    from cache unless the IFC has been replaced (mtime check).
    """
    sub = (
        db.query(models.Submission)
        .filter(
            models.Submission.id == submission_id,
            models.Submission.student_id == student_id,
        )
        .first()
    )
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found")
    if not sub.ifc_path:
        raise HTTPException(status_code=404, detail="No IFC file for this submission")
    ifc_path = Path(sub.ifc_path)
    if not ifc_path.is_file():
        raise HTTPException(status_code=404, detail="IFC file not found on disk")

    try:
        xkt_result = await get_or_convert_xkt_with_metrics(ifc_path)
        update_submission_performance_meta(sub, xkt_result)
        db.commit()
    except RuntimeError as exc:
        db.rollback()
        mark_submission_conversion_failure(sub, str(exc))
        db.commit()
        raise HTTPException(status_code=500, detail=str(exc))

    return FileResponse(
        path=str(xkt_result.path),
        media_type="application/octet-stream",
        filename=ifc_path.stem + ".xkt",
    )
