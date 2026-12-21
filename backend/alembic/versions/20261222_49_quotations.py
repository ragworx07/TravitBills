"""add quotations table

Revision ID: 20261222_49
Revises: 20261222_48
Create Date: 2026-12-22 01:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "20261222_49"
down_revision = "20261222_48"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # A new, separate table: existing bills, reports and stock are untouched.
    op.create_table(
        "quotations",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("quotation_number", sa.String(length=50), nullable=False),
        sa.Column("quotation_date", sa.Date(), nullable=False),
        sa.Column("valid_until", sa.Date(), nullable=True),
        sa.Column("client_id", sa.Integer(), nullable=True),
        sa.Column("client_name", sa.String(length=150), nullable=False),
        sa.Column("company_name", sa.String(length=150), nullable=True),
        sa.Column("is_gst", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("total_amount", sa.Numeric(12, 2), nullable=False, server_default="0"),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="open"),
        sa.Column("converted_bill_id", sa.Integer(), nullable=True),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("document", sa.JSON(), nullable=False),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("deleted_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["client_id"], ["clients.id"], name="fk_quotations_client_id_clients", ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["converted_bill_id"], ["bills.id"], name="fk_quotations_converted_bill_id_bills", ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], name="fk_quotations_created_by_id_users", ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id", name="pk_quotations"),
    )
    op.create_index("ix_quotations_id", "quotations", ["id"])
    op.create_index("ix_quotations_quotation_number", "quotations", ["quotation_number"], unique=True)
    op.create_index("ix_quotations_quotation_date", "quotations", ["quotation_date"])
    op.create_index("ix_quotations_client_id", "quotations", ["client_id"])
    op.create_index("ix_quotations_status", "quotations", ["status"])


def downgrade() -> None:
    op.drop_index("ix_quotations_status", table_name="quotations")
    op.drop_index("ix_quotations_client_id", table_name="quotations")
    op.drop_index("ix_quotations_quotation_date", table_name="quotations")
    op.drop_index("ix_quotations_quotation_number", table_name="quotations")
    op.drop_index("ix_quotations_id", table_name="quotations")
    op.drop_table("quotations")
