from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel


class IdsFileOut(BaseModel):
    id: int
    original_filename: str
    sha256: str
    size_bytes: int
    title: str | None = None
    description: str | None = None
    version: str | None = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
