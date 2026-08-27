"""add dataset code to import runs

Revision ID: 0006_add_dataset_code_to_import_runs
Revises: 0005_add_ids_files_and_check_config
Create Date: 2026-07-07
"""

from alembic import op
import sqlalchemy as sa


revision = "0006_add_dataset_code_to_import_runs"
down_revision = "0005_add_ids_files_and_check_config"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("import_runs", sa.Column("dataset_code", sa.String(length=64), nullable=True))
    op.create_index("ix_import_runs_dataset_code", "import_runs", ["dataset_code"])


def downgrade() -> None:
    op.drop_index("ix_import_runs_dataset_code", table_name="import_runs")
    op.drop_column("import_runs", "dataset_code")
