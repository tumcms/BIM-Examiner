from __future__ import annotations

import re
import shutil
import zipfile
from pathlib import Path
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import db_dep
from app.core.config import settings
from app.db import models
from app.schemas.import_run import ImportRunOut
from app.services.storage import save_upload
from app.services.imports.moodle_csv import import_moodle_grading_csv
from app.services.imports.submissions_zip import index_submissions_zip
from app.services.imports.identification_csv import import_identification_csv
from app.services.imports.assign2_generator import generate_assign2_ifcs
from app.services.imports.research_zip import import_research_ifc_zip

router = APIRouter(prefix="/imports", tags=["imports"])


def _sanitize_dataset_code(dataset_code: str | None) -> str | None:
    if not dataset_code:
        return None
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", dataset_code.strip())
    cleaned = cleaned.strip("_")
    return cleaned or None


@router.get("/runs", response_model=list[ImportRunOut])
def list_import_runs(
    kind: str | None = Query(default=None),
    db: Session = Depends(db_dep),
):
    """Return all import runs, optionally filtered by kind."""
    q = db.query(models.ImportRun)
    if kind:
        q = q.filter(models.ImportRun.kind == kind)
    return q.order_by(models.ImportRun.created_at.desc()).all()


@router.delete("/runs/{run_id}", status_code=204)
def delete_import_run(run_id: int, db: Session = Depends(db_dep)):
    """Delete an import run, its DB records, and the associated files on disk."""
    run = db.query(models.ImportRun).filter(models.ImportRun.id == run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Import run not found")

    # Delete the uploaded file
    uploaded = Path(run.filename)
    if uploaded.exists():
        uploaded.unlink(missing_ok=True)

    # For submissions ZIPs, also remove the extracted directory
    if run.kind == "submissions_zip" and run.assignment_no is not None:
        extracted = (
            Path(settings.data_dir)
            / f"extracted/assignment{run.assignment_no}"
            / uploaded.stem
        )
        if extracted.exists():
            shutil.rmtree(extracted, ignore_errors=True)
    elif run.kind == "research_ifc_zip":
        dataset_part = run.dataset_code or "dataset"
        extracted = Path(settings.data_dir) / "extracted" / "research" / dataset_part / uploaded.stem
        if extracted.exists():
            shutil.rmtree(extracted, ignore_errors=True)

    db.delete(run)
    db.commit()


@router.post("/moodle-csv", response_model=ImportRunOut)
def import_moodle_csv(
    assignment_no: int = Query(..., ge=1, le=3),
    semester: str | None = Query(default=None),
    dataset_code: str | None = Query(default=None),
    use_case_id: int | None = Query(default=None),
    file: UploadFile = File(...),
    db: Session = Depends(db_dep),
):
    dataset_tag = _sanitize_dataset_code(dataset_code)
    subdir = f"imports/assignment{assignment_no}"
    if dataset_tag:
        subdir = f"{subdir}/{dataset_tag}"
    path = save_upload(file, subdir)
    run = models.ImportRun(
        kind="moodle_csv",
        assignment_no=assignment_no,
        semester=semester,
        dataset_code=dataset_tag,
        filename=str(path),
        use_case_id=use_case_id,
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    try:
        _, log = import_moodle_grading_csv(
            db,
            assignment_no=assignment_no,
            csv_path=str(path),
            semester=semester,
            import_run_id=run.id,
            use_case_id=use_case_id,
        )
        run.status = "ok"
        run.log_text = log
    except Exception as e:
        run.status = "error"
        run.log_text = f"Failed: {e!r}"

    db.commit()
    db.refresh(run)
    return run


@router.post("/submissions-zip", response_model=ImportRunOut)
def import_submissions_zip(
    assignment_no: int = Query(..., ge=1, le=3),
    semester: str | None = Query(default=None),
    dataset_code: str | None = Query(default=None),
    use_case_id: int | None = Query(default=None),
    file: UploadFile = File(...),
    db: Session = Depends(db_dep),
):
    dataset_tag = _sanitize_dataset_code(dataset_code)
    subdir = f"imports/assignment{assignment_no}"
    if dataset_tag:
        subdir = f"{subdir}/{dataset_tag}"
    path = save_upload(file, subdir)
    run = models.ImportRun(
        kind="submissions_zip",
        assignment_no=assignment_no,
        semester=semester,
        dataset_code=dataset_tag,
        filename=str(path),
        use_case_id=use_case_id,
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    target_dir = Path(settings.data_dir) / f"extracted/assignment{assignment_no}" / path.stem

    try:
        _, log = index_submissions_zip(
            db,
            assignment_no=assignment_no,
            zip_path=str(path),
            target_dir=str(target_dir),
        )
        run.status = "ok"
        run.log_text = log
    except Exception as e:
        run.status = "error"
        run.log_text = f"Failed: {e!r}"

    db.commit()
    db.refresh(run)
    return run


@router.post("/assignment2-identification", response_model=ImportRunOut)
def import_assignment2_identification(
    dataset_code: str | None = Query(default=None),
    use_case_id: int | None = Query(default=None),
    file: UploadFile = File(...),
    db: Session = Depends(db_dep),
):
    dataset_tag = _sanitize_dataset_code(dataset_code)
    subdir = "imports/assignment2"
    if dataset_tag:
        subdir = f"{subdir}/{dataset_tag}"
    path = save_upload(file, subdir)
    run = models.ImportRun(
        kind="identification_csv",
        assignment_no=2,
        dataset_code=dataset_tag,
        filename=str(path),
        use_case_id=use_case_id,
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    try:
        _, log = import_identification_csv(db, csv_path=str(path))
        run.status = "ok"
        run.log_text = log
    except Exception as e:
        run.status = "error"
        run.log_text = f"Failed: {e!r}"

    db.commit()
    db.refresh(run)
    return run


@router.post("/generate-assign2-ifcs", response_model=ImportRunOut)
def generate_assign2_ifc_variants(
    dataset_code: str | None = Query(default=None),
    gradesheet_csv: UploadFile = File(...),
    ini_ifc: UploadFile = File(...),
    error_guids_csv: UploadFile = File(...),
    db: Session = Depends(db_dep),
):
    """
    Generate per-student IFC variants for Assignment 2 and automatically
    import the resulting evaluation CSV so that BCF grading works immediately.

    Required uploads:
    - ``gradesheet_csv`` – Moodle grading-sheet CSV for Assignment 2.
    - ``ini_ifc`` – Base IFC file that contains the planted errors.
    - ``error_guids_csv`` – One-row CSV mapping check names to base GUIDs::

          Space Accessibility Check,Door Clearance Check,...
          <guid1>,<guid2>,...
    """
    dataset_tag = _sanitize_dataset_code(dataset_code)
    subdir = "imports/assignment2"
    if dataset_tag:
        subdir = f"{subdir}/{dataset_tag}"

    gradesheet_path = save_upload(gradesheet_csv, subdir)
    ini_ifc_path = save_upload(ini_ifc, subdir)
    error_csv_path = save_upload(error_guids_csv, subdir)

    output_dir = Path(settings.data_dir) / "generated" / "assignment2"
    output_dir.mkdir(parents=True, exist_ok=True)

    run = models.ImportRun(
        kind="generate_assign2_ifcs",
        assignment_no=2,
        dataset_code=dataset_tag,
        filename=str(gradesheet_path),
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    try:
        evaluation_csv, gen_log = generate_assign2_ifcs(
            gradesheet_csv_path=str(gradesheet_path),
            ini_ifc_path=str(ini_ifc_path),
            error_guids_csv_path=str(error_csv_path),
            output_dir=str(output_dir),
        )
        _, import_log = import_identification_csv(db, csv_path=evaluation_csv)
        run.status = "ok"
        run.log_text = gen_log + "\n\n" + import_log
    except Exception as e:
        run.status = "error"
        run.log_text = f"Failed: {e!r}"

    db.commit()
    db.refresh(run)
    return run


@router.post("/research-ifc-zip", response_model=ImportRunOut)
def import_research_ifc_zip_endpoint(
    dataset_code: str = Query(..., min_length=1),
    semester: str | None = Query(default=None),
    assignment_no: int = Query(default=1, ge=1, le=1),
    use_case_id: int | None = Query(default=None),
    file: UploadFile = File(...),
    db: Session = Depends(db_dep),
):
    dataset_tag = _sanitize_dataset_code(dataset_code)
    if not dataset_tag:
        raise HTTPException(status_code=400, detail="dataset_code is required")

    path = save_upload(file, f"imports/research/{dataset_tag}")
    run = models.ImportRun(
        kind="research_ifc_zip",
        assignment_no=assignment_no,
        semester=semester,
        dataset_code=dataset_tag,
        filename=str(path),
        use_case_id=use_case_id,
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    target_dir = Path(settings.data_dir) / "extracted" / "research" / dataset_tag / path.stem

    try:
        _, log = import_research_ifc_zip(
            db=db,
            zip_path=str(path),
            target_dir=str(target_dir),
            assignment_no=assignment_no,
            dataset_code=dataset_tag,
            semester=semester,
            import_run_id=run.id,
            use_case_id=use_case_id,
        )
        run.status = "ok"
        run.log_text = log
    except Exception as e:
        run.status = "error"
        run.log_text = f"Failed: {e!r}"

    db.commit()
    db.refresh(run)
    return run


@router.get("/generate-assign2-ifcs/download-zip")
def download_assign2_ifc_zip():
    """
    Stream a ZIP of all generated Assignment 2 IFC variants.
    Call this after a successful ``POST /imports/generate-assign2-ifcs``.
    """
    import io

    ifc_dir = Path(settings.data_dir) / "generated" / "assignment2" / "ifc_variants"
    if not ifc_dir.exists():
        from fastapi import HTTPException
        raise HTTPException(
            status_code=404,
            detail="No generated IFC files found. Run the generator first.",
        )

    def _stream():
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            for ifc_file in sorted(ifc_dir.glob("*.ifc")):
                zf.write(ifc_file, ifc_file.name)
        buf.seek(0)
        yield from buf

    return StreamingResponse(
        _stream(),
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=assignment2_ifc_variants.zip"},
    )
