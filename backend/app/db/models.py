from __future__ import annotations

from datetime import datetime
from sqlalchemy import (
    Integer,
    String,
    DateTime,
    ForeignKey,
    UniqueConstraint,
    Text,
    Float,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import JSON

from app.db.base import Base


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )


class Student(Base, TimestampMixin):
    __tablename__ = "students"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    matriculation_id: Mapped[str | None] = mapped_column(
        String(64), nullable=True, index=True
    )
    full_name: Mapped[str] = mapped_column(String(256), nullable=False)
    email: Mapped[str | None] = mapped_column(String(256), nullable=True, index=True)
    semester: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    import_run_id: Mapped[int | None] = mapped_column(
        ForeignKey("import_runs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    use_case_id: Mapped[int | None] = mapped_column(
        ForeignKey("use_cases.id", ondelete="SET NULL"), nullable=True, index=True
    )

    submissions: Mapped[list["Submission"]] = relationship(
        back_populates="student", cascade="all, delete-orphan"
    )
    evaluations: Mapped[list["Evaluation"]] = relationship(
        back_populates="student", cascade="all, delete-orphan"
    )
    use_case: Mapped["UseCase | None"] = relationship(foreign_keys="[Student.use_case_id]")

    @property
    def use_case_name(self) -> str | None:
        return self.use_case.name if self.use_case else None


class Submission(Base, TimestampMixin):
    __tablename__ = "submissions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    assignment_no: Mapped[int] = mapped_column(Integer, nullable=False, index=True)

    student_id: Mapped[int] = mapped_column(
        ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True
    )
    student: Mapped["Student"] = relationship(back_populates="submissions")

    # Moodle submission identifier (useful for mapping ZIP exports)
    submission_id: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)

    original_archive_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    extracted_dir: Mapped[str | None] = mapped_column(String(1024), nullable=True)

    # Convenience pointers to primary files (optional)
    ifc_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    bcfzip_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)

    # Any indexing/mapping metadata you compute
    index_meta: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)

    __table_args__ = (
        UniqueConstraint("assignment_no", "student_id", name="uq_submission_assignment_student"),
    )

    def _viewer_performance(self) -> dict:
        meta = self.index_meta or {}
        perf = meta.get("viewer_performance", {})
        return perf if isinstance(perf, dict) else {}

    @property
    def model_file(self) -> str | None:
        return self._viewer_performance().get("model_file")

    @property
    def model_file_size_mb(self) -> float | None:
        return self._viewer_performance().get("file_size_mb")

    @property
    def first_conversion_s(self) -> float | None:
        return self._viewer_performance().get("first_conversion_s")

    @property
    def cached_load_s(self) -> float | None:
        return self._viewer_performance().get("cached_load_s")

    @property
    def grading_time_s(self) -> float | None:
        return self._viewer_performance().get("grading_time_s")

    @property
    def ifc_schema(self) -> str | None:
        return self._viewer_performance().get("ifc_schema")

    @property
    def xkt_size_mb(self) -> float | None:
        return self._viewer_performance().get("xkt_size_mb")

    @property
    def size_reduction_percent(self) -> float | None:
        return self._viewer_performance().get("size_reduction_percent")

    @property
    def dataset_code(self) -> str | None:
        meta = self.index_meta or {}
        value = meta.get("dataset_code") if isinstance(meta, dict) else None
        return str(value) if value else None

    def _renderings(self) -> dict:
        meta = self.index_meta or {}
        renderings = meta.get("renderings", {})
        return renderings if isinstance(renderings, dict) else {}

    @property
    def render_interior_path(self) -> str | None:
        return self._renderings().get("interior")

    @property
    def render_exterior_path(self) -> str | None:
        return self._renderings().get("exterior")

    @property
    def render_overview_path(self) -> str | None:
        return self._renderings().get("overview")


class SubmissionMetricEvent(Base):
    """Append-only record of one measured operation on a submission.

    Unlike Submission.index_meta['viewer_performance'] (which stores running
    totals and last-values, overwritten in place), each row here is an
    immutable snapshot of a single conversion/grading/check attempt. This is
    what makes trend analysis (over time, over repeated attempts) and
    percentile stats (p95, not just mean) possible, and lets bulk operations
    (e.g. the background XKT cache-warmup task) durably record outcomes that
    would otherwise only reach a log line.
    """

    __tablename__ = "submission_metric_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    submission_id: Mapped[int] = mapped_column(
        ForeignKey("submissions.id", ondelete="CASCADE"), nullable=False, index=True
    )

    # "xkt_conversion" | "xkt_cache_hit" | "grading" | "ifc_analysis" | "ids_check" | "bcf_check"
    kind: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    # "success" | "failure"
    outcome: Mapped[str] = mapped_column(String(16), nullable=False, index=True)

    elapsed_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    file_size_bytes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    result_size_bytes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    rss_delta_mb: Mapped[float | None] = mapped_column(Float, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Correlates rows produced by the same bulk operation, e.g.
    # "auto-grade-all-ifc:2026-08-21T10:00:00Z", so a batch's async/
    # background outcomes can be looked up later even though the triggering
    # HTTP request already returned.
    batch_tag: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)

    # Free-form measurement-specific payload, e.g. {"score_ratio": 0.82,
    # "total_checks": 40, "total_checks_pass": 33} for an ids_check event.
    extra: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False, index=True
    )


class Evaluation(Base, TimestampMixin):
    __tablename__ = "evaluations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    assignment_no: Mapped[int] = mapped_column(Integer, nullable=False, index=True)

    student_id: Mapped[int] = mapped_column(
        ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True
    )
    student: Mapped["Student"] = relationship(back_populates="evaluations")

    # Store rubric/slider fields here
    data: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    # Immutable copy of the ruleset definitions/version used when this row was saved.
    ruleset_snapshot: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    total_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    research_suitability: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    research_reason_code: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    comment: Mapped[str | None] = mapped_column(Text, nullable=True)

    __table_args__ = (
        UniqueConstraint("assignment_no", "student_id", name="uq_evaluation_assignment_student"),
    )


class ImportRun(Base, TimestampMixin):
    __tablename__ = "import_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(64), nullable=False, index=True)  # moodle_csv/submissions_zip/identification_csv
    assignment_no: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    semester: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    dataset_code: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    filename: Mapped[str] = mapped_column(String(512), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="ok")
    log_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    use_case_id: Mapped[int | None] = mapped_column(
        ForeignKey("use_cases.id", ondelete="SET NULL"), nullable=True, index=True
    )

    students: Mapped[list["Student"]] = relationship(
        foreign_keys="[Student.import_run_id]",
        primaryjoin="ImportRun.id == Student.import_run_id",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    use_case: Mapped["UseCase | None"] = relationship(back_populates="import_runs")

    @property
    def student_count(self) -> int:
        return len(self.students)


class UseCase(Base, TimestampMixin):
    """A guided Teaching or Research pipeline that groups one or more import runs
    (datasets) together and tracks which pipeline step the instructor last visited."""
    __tablename__ = "use_cases"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False, index=True)  # teaching/research
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    semester: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    assignment_numbers: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    current_step: Mapped[str] = mapped_column(String(64), nullable=False)
    active_ruleset_ids: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    disabled_check_keys: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    assignment_ruleset_overrides: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)

    import_runs: Mapped[list["ImportRun"]] = relationship(
        back_populates="use_case",
        foreign_keys="[ImportRun.use_case_id]",
    )

    @property
    def dataset_count(self) -> int:
        return len(self.import_runs)


class IdentificationRow(Base, TimestampMixin):
    __tablename__ = "identification_rows"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    guid: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    expected_topic: Mapped[str | None] = mapped_column(String(256), nullable=True)
    expected_description: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    meta: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)


class CustomRuleset(Base, TimestampMixin):
    """User-created rulesets assembled from check items, stored in the database."""
    __tablename__ = "custom_rulesets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    # JSON arrays
    tags: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    # list of {key, label, description, category, autoGradable, maxScore}
    checks: Mapped[list] = mapped_column(JSON, default=list, nullable=False)


class CustomCheck(Base, TimestampMixin):
    """User-created check items stored in the database, available in the check library."""
    __tablename__ = "custom_checks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    key: Mapped[str] = mapped_column(String(128), nullable=False, unique=True, index=True)
    label: Mapped[str] = mapped_column(String(256), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    category: Mapped[str] = mapped_column(String(128), nullable=False)
    auto_gradable: Mapped[bool] = mapped_column(default=False, nullable=False)
    max_score: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    check_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    parameter_config: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    ids_config: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class IdsFile(Base, TimestampMixin):
    """Uploaded reusable IDS files for IDS-based custom checks."""
    __tablename__ = "ids_files"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    original_filename: Mapped[str] = mapped_column(String(512), nullable=False)
    stored_path: Mapped[str] = mapped_column(String(1024), nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str | None] = mapped_column(String(256), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    version: Mapped[str | None] = mapped_column(String(128), nullable=True)
