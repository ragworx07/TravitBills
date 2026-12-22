"""add delivery challans table

Revision ID: 20261222_51
Revises: 20261222_50
Create Date: 2026-12-22 10:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "20261222_51"
down_revision = "20261222_50"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # A new, separate table: existing bills, reports and stock are untouched.
    op.create_table(
        "delivery_challans",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("challan_number", sa.String(length=16), nullable=False),
        sa.Column("challan_date", sa.Date(), nullable=False),
        sa.Column("order_ref_no", sa.String(length=50), nullable=True),
        sa.Column("client_id", sa.Integer(), nullable=True),
        sa.Column("consignee_name", sa.String(length=150), nullable=False),
        sa.Column("reason", sa.String(length=30), nullable=False),
        sa.Column("total_amount", sa.Numeric(12, 2), nullable=False, server_default="0"),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="open"),
        sa.Column("converted_bill_id", sa.Integer(), nullable=True),
        sa.Column("document", sa.JSON(), nullable=False),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("deleted_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["client_id"], ["clients.id"], name="fk_delivery_challans_client_id_clients", ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["converted_bill_id"], ["bills.id"], name="fk_delivery_challans_converted_bill_id_bills", ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["created_by_id"], ["users.id"], name="fk_delivery_challans_created_by_id_users", ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id", name="pk_delivery_challans"),
    )
    op.create_index("ix_delivery_challans_challan_number", "delivery_challans", ["challan_number"], unique=True)
    op.create_index("ix_delivery_challans_date_id", "delivery_challans", ["challan_date", "id"])
    op.create_index("ix_delivery_challans_client_id", "delivery_challans", ["client_id"])
    op.create_index("ix_delivery_challans_status", "delivery_challans", ["status"])
    op.create_index("ix_delivery_challans_converted_bill_id", "delivery_challans", ["converted_bill_id"])


def downgrade() -> None:
    op.drop_table("delivery_challans")
