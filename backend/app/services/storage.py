from __future__ import annotations

import os
import shutil
import zipfile
from pathlib import Path
from typing import Optional

from fastapi import UploadFile

from app.core.config import settings


def ensure_data_dir() -> Path:
    p = Path(settings.data_dir)
    p.mkdir(parents=True, exist_ok=True)
    return p


def save_upload(upload: UploadFile, subdir: str) -> Path:
    base = ensure_data_dir() / subdir
    base.mkdir(parents=True, exist_ok=True)
    filename = os.path.basename(upload.filename or "upload.bin")
    out = base / filename
    with out.open("wb") as f:
        shutil.copyfileobj(upload.file, f, length=10 * 1024 * 1024)  # 10 MB chunks
    return out


def extract_zip(zip_path: Path, target_dir: Path) -> None:
    target_dir.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "r") as z:
        z.extractall(target_dir)


def guess_primary_file(extracted_dir: Path, suffixes: list[str]) -> Optional[Path]:
    for suf in suffixes:
        for p in extracted_dir.rglob(f"*{suf}"):
            return p
    return None
