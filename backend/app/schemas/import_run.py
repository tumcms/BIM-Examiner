from pydantic import BaseModel
from datetime import datetime
from typing import Optional


class ImportRunOut(BaseModel):
    id: int
    kind: str
    assignment_no: Optional[int] = None
    semester: Optional[str] = None
    dataset_code: Optional[str] = None
    filename: str
    status: str
    log_text: Optional[str] = None
    student_count: int = 0
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
