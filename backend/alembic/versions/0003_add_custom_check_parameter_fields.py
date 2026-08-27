"""add custom check parameter fields

Revision ID: 0003_add_custom_check_parameter_fields
Revises: 0002_add_evaluation_ruleset_snapshot
Create Date: 2026-06-10
"""

from alembic import op
import sqlalchemy as sa


revision = "0003_add_custom_check_parameter_fields"
down_revision = "0002_add_evaluation_ruleset_snapshot"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("custom_checks", sa.Column("check_type", sa.String(length=64), nullable=True))
    op.add_column("custom_checks", sa.Column("parameter_config", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("custom_checks", "parameter_config")
    op.drop_column("custom_checks", "check_type")

