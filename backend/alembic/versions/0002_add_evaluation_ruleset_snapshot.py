"""add evaluation ruleset snapshot

Revision ID: 0002_add_evaluation_ruleset_snapshot
Revises: 0001_add_semester_import_run_id
Create Date: 2026-06-10
"""

from alembic import op
import sqlalchemy as sa


revision = "0002_add_evaluation_ruleset_snapshot"
down_revision = "0001_add_semester_import_run_id"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "evaluations",
        sa.Column(
            "ruleset_snapshot",
            sa.JSON(),
            server_default=sa.text("'{}'::json"),
            nullable=False,
        ),
    )
    op.alter_column("evaluations", "ruleset_snapshot", server_default=None)


def downgrade() -> None:
    op.drop_column("evaluations", "ruleset_snapshot")

