"""let an unused product be deleted without removing its row

Revision ID: 20261226_54
Revises: 20261226_53
Create Date: 2026-12-26 18:00:00
"""

from alembic import op


revision = "20261226_54"
down_revision = "20261226_53"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The app adds the same column when it starts, so it may already be there.
    op.execute("ALTER TABLE material_master ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITHOUT TIME ZONE")
    # A product name stays unique, but the name of a deleted product can be used again.
    op.execute("ALTER TABLE material_master DROP CONSTRAINT IF EXISTS uq_material_master_name")
    op.execute("ALTER TABLE material_master DROP CONSTRAINT IF EXISTS material_master_name_key")
    op.execute("DROP INDEX IF EXISTS uq_material_master_name")
    op.execute("CREATE UNIQUE INDEX uq_material_master_name ON material_master (name) WHERE deleted_at IS NULL")


def downgrade() -> None:
    # Two products may share a name by now, so the deleted ones get their id added to it.
    op.execute("UPDATE material_master SET name = left(name, 105) || ' #' || id WHERE deleted_at IS NOT NULL")
    op.execute("DROP INDEX IF EXISTS uq_material_master_name")
    op.execute("ALTER TABLE material_master ADD CONSTRAINT uq_material_master_name UNIQUE (name)")
    op.execute("ALTER TABLE material_master DROP COLUMN IF EXISTS deleted_at")
