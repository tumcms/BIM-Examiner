"""add ids files and ids check config

Revision ID: 0005_add_ids_files_and_check_config
Revises: 0004_add_research_suitability_fields
Create Date: 2026-07-03
"""

from alembic import op
import sqlalchemy as sa


revision = "0005_add_ids_files_and_check_config"
down_revision = "0004_add_research_suitability_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("custom_checks", sa.Column("ids_config", sa.JSON(), nullable=True))
    op.create_table(
        "ids_files",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("original_filename", sa.String(length=512), nullable=False),
        sa.Column("stored_path", sa.String(length=1024), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=256), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("version", sa.String(length=128), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_ids_files_sha256", "ids_files", ["sha256"])


def downgrade() -> None:
    op.drop_index("ix_ids_files_sha256", table_name="ids_files")
    op.drop_table("ids_files")
    op.drop_column("custom_checks", "ids_config")
