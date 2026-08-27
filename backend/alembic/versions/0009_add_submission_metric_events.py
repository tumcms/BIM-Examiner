"""add submission_metric_events

Revision ID: 0009_add_submission_metric_events
Revises: 0008_add_use_case_id_to_students
Create Date: 2026-08-21
"""

from alembic import op
import sqlalchemy as sa


revision = "0009_add_submission_metric_events"
down_revision = "0008_add_use_case_id_to_students"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "submission_metric_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("submission_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("outcome", sa.String(length=16), nullable=False),
        sa.Column("elapsed_s", sa.Float(), nullable=True),
        sa.Column("file_size_bytes", sa.Integer(), nullable=True),
        sa.Column("result_size_bytes", sa.Integer(), nullable=True),
        sa.Column("rss_delta_mb", sa.Float(), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("batch_tag", sa.String(length=128), nullable=True),
        sa.Column("extra", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index(
        "ix_submission_metric_events_submission_id",
        "submission_metric_events",
        ["submission_id"],
    )
    op.create_index(
        "ix_submission_metric_events_kind", "submission_metric_events", ["kind"]
    )
    op.create_index(
        "ix_submission_metric_events_outcome", "submission_metric_events", ["outcome"]
    )
    op.create_index(
        "ix_submission_metric_events_batch_tag", "submission_metric_events", ["batch_tag"]
    )
    op.create_index(
        "ix_submission_metric_events_created_at", "submission_metric_events", ["created_at"]
    )
    op.create_foreign_key(
        "fk_submission_metric_events_submission_id",
        "submission_metric_events",
        "submissions",
        ["submission_id"],
        ["id"],
        ondelete="CASCADE",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_submission_metric_events_submission_id",
        "submission_metric_events",
        type_="foreignkey",
    )
    op.drop_index("ix_submission_metric_events_created_at", table_name="submission_metric_events")
    op.drop_index("ix_submission_metric_events_batch_tag", table_name="submission_metric_events")
    op.drop_index("ix_submission_metric_events_outcome", table_name="submission_metric_events")
    op.drop_index("ix_submission_metric_events_kind", table_name="submission_metric_events")
    op.drop_index("ix_submission_metric_events_submission_id", table_name="submission_metric_events")
    op.drop_table("submission_metric_events")
