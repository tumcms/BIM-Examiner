"""add ruleset selection fields to use_cases

Revision ID: 0010_add_ruleset_selection_to_use_cases
Revises: 0009_add_submission_metric_events
Create Date: 2026-08-21
"""

from alembic import op
import sqlalchemy as sa


revision = "0010_add_ruleset_selection_to_use_cases"
down_revision = "0009_add_submission_metric_events"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "use_cases",
        sa.Column("active_ruleset_ids", sa.JSON(), nullable=False, server_default="[]"),
    )
    op.add_column(
        "use_cases",
        sa.Column("disabled_check_keys", sa.JSON(), nullable=False, server_default="{}"),
    )
    op.add_column(
        "use_cases",
        sa.Column("assignment_ruleset_overrides", sa.JSON(), nullable=False, server_default="{}"),
    )


def downgrade() -> None:
    op.drop_column("use_cases", "assignment_ruleset_overrides")
    op.drop_column("use_cases", "disabled_check_keys")
    op.drop_column("use_cases", "active_ruleset_ids")
