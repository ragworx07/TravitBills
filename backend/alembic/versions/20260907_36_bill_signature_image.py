"""add gst invoice signature image (ensuring bills/bill_items exist on fresh runs)

Revision ID: 20260907_36
Revises: 20260901_35
Create Date: 2026-09-07 00:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "20260907_36"
down_revision = "20260901_35"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS bills (
                id SERIAL PRIMARY KEY,
                bill_number VARCHAR(50) NOT NULL UNIQUE,
                project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
                custom_project_name VARCHAR(150),
                shareholder_id INTEGER REFERENCES project_shareholders(id) ON DELETE SET NULL,
                bill_date DATE NOT NULL DEFAULT CURRENT_DATE,
                due_date DATE NOT NULL DEFAULT CURRENT_DATE,
                client_name VARCHAR(150) NOT NULL,
                company_name VARCHAR(150),
                billing_address VARCHAR(255),
                billing_city VARCHAR(120),
                billing_pincode VARCHAR(12),
                seal_type VARCHAR(50) NOT NULL DEFAULT 'primary',
                subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
                cgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                sgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                status VARCHAR(50) NOT NULL DEFAULT 'unpaid',
                notes TEXT,
                signature_image TEXT,
                deleted_at TIMESTAMP WITHOUT TIME ZONE,
                created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS bill_items (
                id SERIAL PRIMARY KEY,
                bill_id INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
                description VARCHAR(255) NOT NULL,
                hsn_code VARCHAR(50) DEFAULT '',
                cgst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
                sgst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
                cgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                sgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                quantity NUMERIC(12, 3) NOT NULL DEFAULT 1,
                rate NUMERIC(12, 2) NOT NULL DEFAULT 0,
                amount NUMERIC(12, 2) NOT NULL DEFAULT 0
            );
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS signature_image TEXT;
            """
        )
    )


def downgrade() -> None:
    op.execute(sa.text("ALTER TABLE bills DROP COLUMN IF EXISTS signature_image;"))
