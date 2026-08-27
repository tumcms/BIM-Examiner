from __future__ import annotations

from datetime import date, datetime
from typing import Any, List, Optional

from pydantic import BaseModel, Field


class CheckItemSchema(BaseModel):
    key: str
    label: str
    description: str
    category: str
    autoGradable: bool
    maxScore: float
    checkType: Optional[str] = None
    parameterConfig: Optional[dict[str, Any]] = None
    idsConfig: Optional[dict[str, Any]] = None


class BuiltinRulesetOut(BaseModel):
    id: str
    name: str
    description: str
    assignmentNo: Optional[int] = None
    tags: List[str] = []
    checks: List[CheckItemSchema] = []
    version: int
    versionTag: str
    effectiveFrom: date
    effectiveTo: Optional[date] = None
    source: str = "builtin"


class CustomRulesetCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=256)
    description: Optional[str] = None
    tags: List[str] = []
    checks: List[CheckItemSchema] = []


class CustomRulesetOut(BaseModel):
    id: int
    name: str
    description: Optional[str] = None
    tags: List[str] = []
    checks: List[Any] = []
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
