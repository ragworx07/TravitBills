"""remember the earlier numbers of a renumbered invoice

Revision ID: 20261226_53
Revises: 20261226_52
Create Date: 2026-12-26 16:30:00
"""

from alembic import op
import sqlalchemy as sa


revision = "20261226_53"
down_revision = "20261226_52"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("bills", sa.Column("previous_numbers", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("bills", "previous_numbers")
