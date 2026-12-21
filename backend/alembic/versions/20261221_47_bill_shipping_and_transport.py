"""add Ship To, reverse charge and transport details to bills

Revision ID: 20261221_47
Revises: 20261218_46
Create Date: 2026-12-21 00:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "20261221_47"
down_revision = "20261218_46"
branch_labels = None
depends_on = None


_NULLABLE_COLUMNS = (
    ("shipping_name", 150),
    ("shipping_address", 255),
    ("shipping_city", 120),
    ("shipping_pincode", 12),
    ("shipping_state", 80),
    ("shipping_gstin", 30),
    ("transport_name", 120),
    ("vehicle_number", 40),
    ("eway_bill_no", 40),
)


def upgrade() -> None:
    # All new columns are nullable or have a default, so existing bills are untouched.
    for name, length in _NULLABLE_COLUMNS:
        op.add_column("bills", sa.Column(name, sa.String(length=length), nullable=True))
    op.add_column(
        "bills",
        sa.Column("reverse_charge", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("bills", "reverse_charge")
    for name, _ in reversed(_NULLABLE_COLUMNS):
        op.drop_column("bills", name)
