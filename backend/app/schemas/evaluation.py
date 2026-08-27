from pydantic import BaseModel, Field
from datetime import datetime
from typing import Optional


class EvaluationUpsert(BaseModel):
    data: dict = Field(default_factory=dict)
    ruleset_snapshot: dict = Field(default_factory=dict)
    total_score: float = 0.0
    research_suitability: Optional[str] = None
    research_reason_code: Optional[str] = None
    comment: Optional[str] = None


class EvaluationOut(BaseModel):
    id: int
    assignment_no: int
    student_id: int
    data: dict
    ruleset_snapshot: dict = Field(default_factory=dict)
    total_score: float
    research_suitability: Optional[str] = None
    research_reason_code: Optional[str] = None
    comment: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class StudentBrief(BaseModel):
    id: int
    full_name: str
    matriculation_id: Optional[str] = None
    email: Optional[str] = None
    use_case_id: Optional[int] = None
    use_case_name: Optional[str] = None

    class Config:
        from_attributes = True


class SubmissionBrief(BaseModel):
    id: int
    assignment_no: int
    ifc_path: Optional[str] = None
    bcfzip_path: Optional[str] = None
    model_file: Optional[str] = None
    model_file_size_mb: Optional[float] = None
    first_conversion_s: Optional[float] = None
    cached_load_s: Optional[float] = None
    grading_time_s: Optional[float] = None
    ifc_schema: Optional[str] = None
    dataset_code: Optional[str] = None
    xkt_size_mb: Optional[float] = None
    size_reduction_percent: Optional[float] = None

    class Config:
        from_attributes = True


class EvaluationSummary(BaseModel):
    """Evaluation enriched with student and (optionally) submission info."""
    id: int
    assignment_no: int
    student_id: int
    data: dict
    ruleset_snapshot: dict = Field(default_factory=dict)
    total_score: float
    research_suitability: Optional[str] = None
    research_reason_code: Optional[str] = None
    comment: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    student: StudentBrief
    submission: Optional[SubmissionBrief] = None

    class Config:
        from_attributes = True
