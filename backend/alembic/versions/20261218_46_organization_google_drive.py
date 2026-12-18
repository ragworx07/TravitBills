"""store the organization Google Drive connection

Revision ID: 20261218_46
Revises: 20261214_45
Create Date: 2026-12-18 00:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "20261218_46"
down_revision = "20261214_45"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "organization_google_drive",
        sa.Column("id", sa.Integer(), sa.Identity(always=False), primary_key=True),
        sa.Column("google_email", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("refresh_token_encrypted", sa.Text(), nullable=False),
        sa.Column("backup_folder_id", sa.String(length=128), nullable=True),
        sa.Column("connected_by_user_id", sa.Integer(), nullable=True),
        sa.Column("connected_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["connected_by_user_id"], ["users.id"], ondelete="SET NULL"),
    )


def downgrade() -> None:
    op.drop_table("organization_google_drive")
