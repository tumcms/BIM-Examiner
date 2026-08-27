from pydantic import BaseModel
from datetime import datetime
from typing import Optional


class StudentOut(BaseModel):
    id: int
    matriculation_id: Optional[str] = None
    full_name: str
    email: Optional[str] = None
    semester: Optional[str] = None
    import_run_id: Optional[int] = None
    use_case_id: Optional[int] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
