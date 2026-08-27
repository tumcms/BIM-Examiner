from __future__ import annotations

import os
import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.api.deps import db_dep
from app.core.config import settings
from app.db import models
from app.schemas.ids_file import IdsFileOut
from app.services.ids_checker import read_ids_metadata, sha256_file

router = APIRouter(prefix="/ids-files", tags=["ids-files"])


@router.get("", response_model=list[IdsFileOut])
def list_ids_files(db: Session = Depends(db_dep)):
    return db.query(models.IdsFile).order_by(models.IdsFile.id.desc()).all()


@router.get("/{ids_file_id}", response_model=IdsFileOut)
def get_ids_file(ids_file_id: int, db: Session = Depends(db_dep)):
    row = db.get(models.IdsFile, ids_file_id)
    if not row:
        raise HTTPException(status_code=404, detail="IDS file not found")
    return row


@router.post("", response_model=IdsFileOut, status_code=201)
def upload_ids_file(file: UploadFile = File(...), db: Session = Depends(db_dep)):
    filename = os.path.basename(file.filename or "upload.ids")
    if not filename.lower().endswith(".ids"):
        raise HTTPException(status_code=400, detail="Expected an .ids file")

    base = Path(settings.data_dir) / "ids"
    base.mkdir(parents=True, exist_ok=True)
    tmp_path = base / f".upload-{filename}"
    with tmp_path.open("wb") as f:
        shutil.copyfileobj(file.file, f, length=1024 * 1024)

    try:
        metadata = read_ids_metadata(tmp_path)
        digest = sha256_file(tmp_path)
        final_path = base / f"{digest}.ids"
        if final_path.exists():
            tmp_path.unlink(missing_ok=True)
        else:
            tmp_path.rename(final_path)
    except Exception as exc:
        tmp_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"Invalid IDS file: {exc}") from exc

    row = models.IdsFile(
        original_filename=filename,
        stored_path=str(final_path),
        sha256=digest,
        size_bytes=final_path.stat().st_size,
        title=metadata.get("title"),
        description=metadata.get("description"),
        version=metadata.get("version"),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.delete("/{ids_file_id}", status_code=204)
def delete_ids_file(ids_file_id: int, db: Session = Depends(db_dep)):
    row = db.get(models.IdsFile, ids_file_id)
    if not row:
        raise HTTPException(status_code=404, detail="IDS file not found")

    for check in db.query(models.CustomCheck).all():
        config = check.ids_config or {}
        if config.get("idsFileId") == ids_file_id or config.get("ids_file_id") == ids_file_id:
            raise HTTPException(status_code=409, detail="IDS file is used by a custom check")

    for ruleset in db.query(models.CustomRuleset).all():
        for check in ruleset.checks or []:
            if not isinstance(check, dict):
                continue
            config = check.get("idsConfig") or check.get("ids_config") or {}
            if config.get("idsFileId") == ids_file_id or config.get("ids_file_id") == ids_file_id:
                raise HTTPException(status_code=409, detail="IDS file is used by a custom ruleset")

    path = Path(row.stored_path)
    db.delete(row)
    db.commit()
    path.unlink(missing_ok=True)
