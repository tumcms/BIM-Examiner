from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.core.http_metrics import HttpMetricsMiddleware
from app.db.base import Base
from app.db.session import engine

from app.api.routes.health import router as health_router
from app.api.routes.imports import router as imports_router
from app.api.routes.students import router as students_router
from app.api.routes.evaluations import router as evaluations_router
from app.api.routes.checker import router as checker_router
from app.api.routes.xkt import router as xkt_router
from app.api.routes.rulesets import router as rulesets_router
from app.api.routes.checks import router as checks_router
from app.api.routes.ids_files import router as ids_files_router
from app.api.routes.use_cases import router as use_cases_router


def create_app() -> FastAPI:
    app = FastAPI(title=settings.app_name)

    @app.on_event("startup")
    def _init_db() -> None:
        from app.db import models  # noqa: F401 – ensure all models are registered
        from sqlalchemy import text

        # Create any tables that don't exist yet (no-op for existing tables)
        Base.metadata.create_all(bind=engine)

        # Idempotently add new columns introduced after the initial schema was created
        _ddl = [
            "ALTER TABLE students ADD COLUMN IF NOT EXISTS semester VARCHAR(64)",
            "ALTER TABLE students ADD COLUMN IF NOT EXISTS import_run_id INTEGER",
            "ALTER TABLE import_runs ADD COLUMN IF NOT EXISTS semester VARCHAR(64)",
            "ALTER TABLE import_runs ADD COLUMN IF NOT EXISTS dataset_code VARCHAR(64)",
            "ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS ruleset_snapshot JSON DEFAULT '{}'::json NOT NULL",
            "ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS research_suitability VARCHAR(64)",
            "ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS research_reason_code VARCHAR(128)",
            "ALTER TABLE custom_checks ADD COLUMN IF NOT EXISTS check_type VARCHAR(64)",
            "ALTER TABLE custom_checks ADD COLUMN IF NOT EXISTS parameter_config JSON",
            "ALTER TABLE custom_checks ADD COLUMN IF NOT EXISTS ids_config JSON",
            """CREATE TABLE IF NOT EXISTS ids_files (
                id SERIAL PRIMARY KEY,
                original_filename VARCHAR(512) NOT NULL,
                stored_path VARCHAR(1024) NOT NULL,
                sha256 VARCHAR(64) NOT NULL,
                size_bytes INTEGER NOT NULL,
                title VARCHAR(256),
                description TEXT,
                version VARCHAR(128),
                created_at TIMESTAMP NOT NULL,
                updated_at TIMESTAMP NOT NULL
            )""",
            """CREATE TABLE IF NOT EXISTS use_cases (
                id SERIAL PRIMARY KEY,
                kind VARCHAR(32) NOT NULL,
                name VARCHAR(256) NOT NULL,
                semester VARCHAR(64),
                assignment_numbers JSON DEFAULT '[]'::json NOT NULL,
                current_step VARCHAR(64) NOT NULL,
                created_at TIMESTAMP NOT NULL,
                updated_at TIMESTAMP NOT NULL
            )""",
            "ALTER TABLE import_runs ADD COLUMN IF NOT EXISTS use_case_id INTEGER",
            "ALTER TABLE students ADD COLUMN IF NOT EXISTS use_case_id INTEGER",
            """CREATE TABLE IF NOT EXISTS submission_metric_events (
                id SERIAL PRIMARY KEY,
                submission_id INTEGER NOT NULL,
                kind VARCHAR(32) NOT NULL,
                outcome VARCHAR(16) NOT NULL,
                elapsed_s DOUBLE PRECISION,
                file_size_bytes INTEGER,
                result_size_bytes INTEGER,
                rss_delta_mb DOUBLE PRECISION,
                error TEXT,
                batch_tag VARCHAR(128),
                extra JSON DEFAULT '{}'::json NOT NULL,
                created_at TIMESTAMP NOT NULL
            )""",
            # Indexes (CREATE INDEX IF NOT EXISTS)
            "CREATE INDEX IF NOT EXISTS ix_students_semester ON students(semester)",
            "CREATE INDEX IF NOT EXISTS ix_students_import_run_id ON students(import_run_id)",
            "CREATE INDEX IF NOT EXISTS ix_students_use_case_id ON students(use_case_id)",
            "CREATE INDEX IF NOT EXISTS ix_import_runs_semester ON import_runs(semester)",
            "CREATE INDEX IF NOT EXISTS ix_import_runs_dataset_code ON import_runs(dataset_code)",
            "CREATE INDEX IF NOT EXISTS ix_import_runs_use_case_id ON import_runs(use_case_id)",
            "CREATE INDEX IF NOT EXISTS ix_evaluations_research_suitability ON evaluations(research_suitability)",
            "CREATE INDEX IF NOT EXISTS ix_evaluations_research_reason_code ON evaluations(research_reason_code)",
            "CREATE INDEX IF NOT EXISTS ix_ids_files_sha256 ON ids_files(sha256)",
            "CREATE INDEX IF NOT EXISTS ix_use_cases_kind ON use_cases(kind)",
            "CREATE INDEX IF NOT EXISTS ix_use_cases_semester ON use_cases(semester)",
            "CREATE INDEX IF NOT EXISTS ix_submission_metric_events_submission_id ON submission_metric_events(submission_id)",
            "CREATE INDEX IF NOT EXISTS ix_submission_metric_events_kind ON submission_metric_events(kind)",
            "CREATE INDEX IF NOT EXISTS ix_submission_metric_events_outcome ON submission_metric_events(outcome)",
            "CREATE INDEX IF NOT EXISTS ix_submission_metric_events_batch_tag ON submission_metric_events(batch_tag)",
            "CREATE INDEX IF NOT EXISTS ix_submission_metric_events_created_at ON submission_metric_events(created_at)",
            # FK (only add if not already present – query pg_constraint)
            """DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint WHERE conname='fk_students_import_run_id'
                ) THEN
                    ALTER TABLE students
                        ADD CONSTRAINT fk_students_import_run_id
                        FOREIGN KEY (import_run_id)
                        REFERENCES import_runs(id)
                        ON DELETE SET NULL;
                END IF;
            END $$""",
            """DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint WHERE conname='fk_import_runs_use_case_id'
                ) THEN
                    ALTER TABLE import_runs
                        ADD CONSTRAINT fk_import_runs_use_case_id
                        FOREIGN KEY (use_case_id)
                        REFERENCES use_cases(id)
                        ON DELETE SET NULL;
                END IF;
            END $$""",
            """DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint WHERE conname='fk_students_use_case_id'
                ) THEN
                    ALTER TABLE students
                        ADD CONSTRAINT fk_students_use_case_id
                        FOREIGN KEY (use_case_id)
                        REFERENCES use_cases(id)
                        ON DELETE SET NULL;
                END IF;
            END $$""",
            """DO $$ BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint WHERE conname='fk_submission_metric_events_submission_id'
                ) THEN
                    ALTER TABLE submission_metric_events
                        ADD CONSTRAINT fk_submission_metric_events_submission_id
                        FOREIGN KEY (submission_id)
                        REFERENCES submissions(id)
                        ON DELETE CASCADE;
                END IF;
            END $$""",
        ]
        with engine.begin() as conn:
            for stmt in _ddl:
                conn.execute(text(stmt))

    @app.get("/")
    def root():
        return {"name": settings.app_name, "status": "ok", "docs": "/docs"}
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list(),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(HttpMetricsMiddleware)

    # Dev convenience. For production, use Alembic migrations.

    app.include_router(health_router)
    app.include_router(imports_router)
    app.include_router(students_router)
    app.include_router(evaluations_router)
    app.include_router(checker_router)
    app.include_router(xkt_router)
    app.include_router(rulesets_router)
    app.include_router(checks_router)
    app.include_router(ids_files_router)
    app.include_router(use_cases_router)

    return app


app = create_app()
