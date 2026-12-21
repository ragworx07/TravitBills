"""add buyer contact, PO date and e-invoice details to bills

Revision ID: 20261222_48
Revises: 20261221_47
Create Date: 2026-12-22 00:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "20261222_48"
down_revision = "20261221_47"
branch_labels = None
depends_on = None


_STRING_COLUMNS = (
    ("billing_state", 80),
    ("billing_phone", 30),
    ("shipping_phone", 30),
    ("irn", 80),
    ("ack_no", 40),
)


def upgrade() -> None:
    # Every new column is nullable, so existing bills are untouched.
    for name, length in _STRING_COLUMNS:
        op.add_column("bills", sa.Column(name, sa.String(length=length), nullable=True))
    op.add_column("bills", sa.Column("po_date", sa.Date(), nullable=True))
    op.add_column("bills", sa.Column("ack_date", sa.Date(), nullable=True))
    op.add_column("bills", sa.Column("einvoice_qr", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("bills", "einvoice_qr")
    op.drop_column("bills", "ack_date")
    op.drop_column("bills", "po_date")
    for name, _ in reversed(_STRING_COLUMNS):
        op.drop_column("bills", name)
