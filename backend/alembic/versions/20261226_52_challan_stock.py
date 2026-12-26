"""delivery challans reduce stock

Revision ID: 20261226_52
Revises: 20261222_51
Create Date: 2026-12-26 15:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "20261226_52"
down_revision = "20261222_51"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Challans saved before this never reduced stock, so they start as false and stock stays as it is.
    op.add_column(
        "delivery_challans",
        sa.Column("stock_posted", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("delivery_challans", "stock_posted")
