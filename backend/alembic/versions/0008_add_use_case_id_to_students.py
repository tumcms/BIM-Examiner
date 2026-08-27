"""add use_case_id to students

Revision ID: 0008_add_use_case_id_to_students
Revises: 0007_add_use_cases
Create Date: 2026-08-19
"""

from alembic import op
import sqlalchemy as sa


revision = "0008_add_use_case_id_to_students"
down_revision = "0007_add_use_cases"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("students", sa.Column("use_case_id", sa.Integer(), nullable=True))
    op.create_index("ix_students_use_case_id", "students", ["use_case_id"])
    op.create_foreign_key(
        "fk_students_use_case_id",
        "students",
        "use_cases",
        ["use_case_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint("fk_students_use_case_id", "students", type_="foreignkey")
    op.drop_index("ix_students_use_case_id", table_name="students")
    op.drop_column("students", "use_case_id")
