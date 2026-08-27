"""add research suitability fields

Revision ID: 0004_add_research_suitability_fields
Revises: 0003_add_custom_check_parameter_fields
Create Date: 2026-06-16
"""

from alembic import op
import sqlalchemy as sa


revision = "0004_add_research_suitability_fields"
down_revision = "0003_add_custom_check_parameter_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("evaluations", sa.Column("research_suitability", sa.String(length=64), nullable=True))
    op.add_column("evaluations", sa.Column("research_reason_code", sa.String(length=128), nullable=True))
    op.create_index("ix_evaluations_research_suitability", "evaluations", ["research_suitability"])
    op.create_index("ix_evaluations_research_reason_code", "evaluations", ["research_reason_code"])


def downgrade() -> None:
    op.drop_index("ix_evaluations_research_reason_code", table_name="evaluations")
    op.drop_index("ix_evaluations_research_suitability", table_name="evaluations")
    op.drop_column("evaluations", "research_reason_code")
    op.drop_column("evaluations", "research_suitability")
