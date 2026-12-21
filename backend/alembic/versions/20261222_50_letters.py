"""add letters table for the letter pad

Revision ID: 20261222_50
Revises: 20261222_49
Create Date: 2026-12-22 03:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "20261222_50"
down_revision = "20261222_49"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # A new, separate table: nothing existing is changed.
    op.create_table(
        "letters",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("letter_number", sa.String(length=50), nullable=False),
        sa.Column("letter_date", sa.Date(), nullable=False),
        sa.Column("client_id", sa.Integer(), nullable=True),
        sa.Column("recipient_name", sa.String(length=150), nullable=True),
        sa.Column("recipient_designation", sa.String(length=100), nullable=True),
        sa.Column("recipient_company", sa.String(length=150), nullable=True),
        sa.Column("recipient_address", sa.Text(), nullable=True),
        sa.Column("subject", sa.String(length=250), nullable=True),
        sa.Column("salutation", sa.String(length=100), nullable=True),
        sa.Column("body", sa.Text(), nullable=False, server_default=""),
        sa.Column("closing", sa.String(length=100), nullable=True),
        sa.Column("signatory_name", sa.String(length=100), nullable=True),
        sa.Column("signatory_designation", sa.String(length=100), nullable=True),
        sa.Column("enclosures", sa.Text(), nullable=True),
        sa.Column("cc", sa.Text(), nullable=True),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("deleted_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["client_id"], ["clients.id"], name="fk_letters_client_id_clients", ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], name="fk_letters_created_by_id_users", ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id", name="pk_letters"),
    )
    op.create_index("ix_letters_id", "letters", ["id"])
    op.create_index("ix_letters_letter_number", "letters", ["letter_number"], unique=True)
    op.create_index("ix_letters_letter_date", "letters", ["letter_date"])
    op.create_index("ix_letters_client_id", "letters", ["client_id"])


def downgrade() -> None:
    op.drop_index("ix_letters_client_id", table_name="letters")
    op.drop_index("ix_letters_letter_date", table_name="letters")
    op.drop_index("ix_letters_letter_number", table_name="letters")
    op.drop_index("ix_letters_id", table_name="letters")
    op.drop_table("letters")
