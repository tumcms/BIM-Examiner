"""add semester and import_run_id to students, semester to import_runs

Revision ID: 0001
Revises:
Create Date: 2026-05-29

"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0001_add_semester_import_run_id"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("students", sa.Column("semester", sa.String(64), nullable=True))
    op.add_column("students", sa.Column("import_run_id", sa.Integer(), nullable=True))
    op.create_index("ix_students_semester", "students", ["semester"])
    op.create_index("ix_students_import_run_id", "students", ["import_run_id"])
    op.create_foreign_key(
        "fk_students_import_run_id",
        "students",
        "import_runs",
        ["import_run_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.add_column("import_runs", sa.Column("semester", sa.String(64), nullable=True))
    op.create_index("ix_import_runs_semester", "import_runs", ["semester"])


def downgrade() -> None:
    op.drop_index("ix_import_runs_semester", table_name="import_runs")
    op.drop_column("import_runs", "semester")
    op.drop_constraint("fk_students_import_run_id", "students", type_="foreignkey")
    op.drop_index("ix_students_import_run_id", table_name="students")
    op.drop_index("ix_students_semester", table_name="students")
    op.drop_column("students", "import_run_id")
    op.drop_column("students", "semester")
