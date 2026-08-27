from pydantic import BaseModel
from datetime import datetime
from typing import Optional


class SubmissionOut(BaseModel):
    id: int
    assignment_no: int
    student_id: int
    submission_id: Optional[str] = None

    original_archive_path: Optional[str] = None
    extracted_dir: Optional[str] = None
    ifc_path: Optional[str] = None
    bcfzip_path: Optional[str] = None
    model_file: Optional[str] = None
    model_file_size_mb: Optional[float] = None
    first_conversion_s: Optional[float] = None
    cached_load_s: Optional[float] = None
    ifc_schema: Optional[str] = None
    xkt_size_mb: Optional[float] = None
    size_reduction_percent: Optional[float] = None
    render_interior_path: Optional[str] = None
    render_exterior_path: Optional[str] = None
    render_overview_path: Optional[str] = None

    index_meta: dict

    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
