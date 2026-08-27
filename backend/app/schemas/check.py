from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, Field


class CustomCheckCreate(BaseModel):
    key: str = Field(..., min_length=1, max_length=128, pattern=r"^[a-z0-9_]+$")
    label: str = Field(..., min_length=1, max_length=256)
    description: str = ""
    category: str = Field(..., min_length=1, max_length=128)
    autoGradable: bool = False
    maxScore: float = Field(default=1.0, ge=0, le=100)
    checkType: Optional[str] = None
    parameterConfig: Optional[dict[str, Any]] = None
    idsConfig: Optional[dict[str, Any]] = None


class CustomCheckOut(BaseModel):
    id: int
    key: str
    label: str
    description: str
    category: str
    autoGradable: bool
    maxScore: float
    checkType: Optional[str] = None
    parameterConfig: Optional[dict[str, Any]] = None
    idsConfig: Optional[dict[str, Any]] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

    @classmethod
    def from_orm_row(cls, row: object) -> "CustomCheckOut":
        return cls(
            id=row.id,  # type: ignore[attr-defined]
            key=row.key,  # type: ignore[attr-defined]
            label=row.label,  # type: ignore[attr-defined]
            description=row.description,  # type: ignore[attr-defined]
            category=row.category,  # type: ignore[attr-defined]
            autoGradable=row.auto_gradable,  # type: ignore[attr-defined]
            maxScore=row.max_score,  # type: ignore[attr-defined]
            checkType=row.check_type,  # type: ignore[attr-defined]
            parameterConfig=row.parameter_config,  # type: ignore[attr-defined]
            idsConfig=row.ids_config,  # type: ignore[attr-defined]
            created_at=row.created_at,  # type: ignore[attr-defined]
            updated_at=row.updated_at,  # type: ignore[attr-defined]
        )
