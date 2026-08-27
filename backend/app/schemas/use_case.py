from pydantic import BaseModel
from datetime import datetime
from typing import Optional

from app.schemas.import_run import ImportRunOut


class UseCaseCreate(BaseModel):
    kind: str
    name: str
    semester: Optional[str] = None
    assignment_numbers: list[int] = []


class UseCaseUpdate(BaseModel):
    name: Optional[str] = None
    semester: Optional[str] = None
    current_step: Optional[str] = None
    assignment_numbers: Optional[list[int]] = None
    active_ruleset_ids: Optional[list[str]] = None
    disabled_check_keys: Optional[dict[str, list[str]]] = None
    assignment_ruleset_overrides: Optional[dict[str, str]] = None


class UseCaseOut(BaseModel):
    id: int
    kind: str
    name: str
    semester: Optional[str] = None
    assignment_numbers: list[int] = []
    current_step: str
    active_ruleset_ids: list[str] = []
    disabled_check_keys: dict[str, list[str]] = {}
    assignment_ruleset_overrides: dict[str, str] = {}
    import_runs: list[ImportRunOut] = []
    dataset_count: int = 0
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
