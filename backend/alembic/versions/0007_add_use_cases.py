"""add use cases

Revision ID: 0007_add_use_cases
Revises: 0006_add_dataset_code_to_import_runs
Create Date: 2026-08-19
"""

from alembic import op
import sqlalchemy as sa


revision = "0007_add_use_cases"
down_revision = "0006_add_dataset_code_to_import_runs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "use_cases",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=256), nullable=False),
        sa.Column("semester", sa.String(length=64), nullable=True),
        sa.Column("assignment_numbers", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("current_step", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_use_cases_kind", "use_cases", ["kind"])
    op.create_index("ix_use_cases_semester", "use_cases", ["semester"])

    op.add_column("import_runs", sa.Column("use_case_id", sa.Integer(), nullable=True))
    op.create_index("ix_import_runs_use_case_id", "import_runs", ["use_case_id"])
    op.create_foreign_key(
        "fk_import_runs_use_case_id",
        "import_runs",
        "use_cases",
        ["use_case_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint("fk_import_runs_use_case_id", "import_runs", type_="foreignkey")
    op.drop_index("ix_import_runs_use_case_id", table_name="import_runs")
    op.drop_column("import_runs", "use_case_id")

    op.drop_index("ix_use_cases_semester", table_name="use_cases")
    op.drop_index("ix_use_cases_kind", table_name="use_cases")
    op.drop_table("use_cases")
