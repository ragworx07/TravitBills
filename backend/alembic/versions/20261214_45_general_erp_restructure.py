"""generalize ERP schema for Billing, Inventory Management, and Finance

Revision ID: 20261214_45
Revises: 20260912_44
Create Date: 2026-12-14 00:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "20261214_45"
down_revision = "20260912_44"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        sa.text(
            """
            -- System settings (RBAC permissions, general & organization config)
            CREATE TABLE IF NOT EXISTS system_settings (
                key VARCHAR(100) PRIMARY KEY,
                value JSONB NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );

            -- Customers (clients)
            ALTER TABLE clients ADD COLUMN IF NOT EXISTS state_code VARCHAR(5);
            ALTER TABLE clients ADD COLUMN IF NOT EXISTS pan_number VARCHAR(20);
            ALTER TABLE clients ADD COLUMN IF NOT EXISTS opening_balance NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE clients ADD COLUMN IF NOT EXISTS credit_limit NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE clients ADD COLUMN IF NOT EXISTS payment_terms_days INTEGER NOT NULL DEFAULT 30;
            ALTER TABLE clients ADD COLUMN IF NOT EXISTS notes TEXT;
            ALTER TABLE clients ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;

            -- Products (material_master)
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS sku VARCHAR(60);
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS barcode VARCHAR(80);
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS category VARCHAR(80) NOT NULL DEFAULT 'General';
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS description TEXT;
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS item_type VARCHAR(20) NOT NULL DEFAULT 'goods';
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS purchase_price NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS selling_price NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS mrp NUMERIC(12, 2);
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 18;
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20);
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS opening_stock NUMERIC(12, 3) NOT NULL DEFAULT 0;
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS current_stock NUMERIC(12, 3) NOT NULL DEFAULT 0;
            ALTER TABLE material_master ADD COLUMN IF NOT EXISTS reorder_level NUMERIC(12, 3) NOT NULL DEFAULT 5;
            CREATE INDEX IF NOT EXISTS ix_material_master_sku ON material_master (sku);
            CREATE INDEX IF NOT EXISTS ix_material_master_barcode ON material_master (barcode);

            -- Suppliers (vendor_master)
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS company_name VARCHAR(150);
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS email VARCHAR(255);
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS city VARCHAR(120);
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS state VARCHAR(120);
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS state_code VARCHAR(5);
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS pincode VARCHAR(12);
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS gst_number VARCHAR(30);
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS pan_number VARCHAR(20);
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS payment_terms VARCHAR(120);
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS credit_days INTEGER NOT NULL DEFAULT 30;
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS opening_balance NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE vendor_master ADD COLUMN IF NOT EXISTS notes TEXT;

            -- Sales Invoices (bills & bill_items)
            ALTER TABLE bills ALTER COLUMN project_id DROP NOT NULL;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS custom_project_name VARCHAR(150);
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS doc_type VARCHAR(30) NOT NULL DEFAULT 'gst_tax_invoice';
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS is_gst BOOLEAN NOT NULL DEFAULT TRUE;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS party_gstin VARCHAR(30);
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS place_of_supply VARCHAR(80);
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS supply_type VARCHAR(20) NOT NULL DEFAULT 'intra_state';
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS item_discount_total NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS invoice_discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS round_off NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS reference_no VARCHAR(80);
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS terms_and_conditions TEXT;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS stock_posted BOOLEAN NOT NULL DEFAULT FALSE;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP WITHOUT TIME ZONE;
            ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
            CREATE INDEX IF NOT EXISTS ix_bills_doc_type ON bills (doc_type);
            CREATE INDEX IF NOT EXISTS ix_bills_client_id ON bills (client_id);
            CREATE INDEX IF NOT EXISTS ix_bills_bill_date ON bills (bill_date);
            CREATE INDEX IF NOT EXISTS ix_bills_status ON bills (status);

            ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS product_id INTEGER REFERENCES material_master(id) ON DELETE SET NULL;
            ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS unit VARCHAR(30) NOT NULL DEFAULT 'pcs';
            ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0;
            ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0;
            ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS igst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0;
            ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
            CREATE INDEX IF NOT EXISTS ix_bill_items_product_id ON bill_items (product_id);

            CREATE TABLE IF NOT EXISTS bill_payments (
                id SERIAL PRIMARY KEY,
                bill_id INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
                client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
                payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
                amount NUMERIC(12, 2) NOT NULL,
                payment_mode VARCHAR(50) NOT NULL DEFAULT 'Bank Transfer',
                reference_no VARCHAR(80),
                notes TEXT,
                created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
                deleted_at TIMESTAMP WITHOUT TIME ZONE
            );
            CREATE INDEX IF NOT EXISTS ix_bill_payments_bill_id ON bill_payments (bill_id);
            CREATE INDEX IF NOT EXISTS ix_bill_payments_client_id ON bill_payments (client_id);
            CREATE INDEX IF NOT EXISTS ix_bill_payments_payment_date ON bill_payments (payment_date);

            -- Purchase Bills
            CREATE TABLE IF NOT EXISTS purchase_bills (
                id SERIAL PRIMARY KEY,
                bill_number VARCHAR(50) NOT NULL UNIQUE,
                supplier_invoice_no VARCHAR(80),
                supplier_id INTEGER NOT NULL REFERENCES vendor_master(id) ON DELETE RESTRICT,
                supplier_name VARCHAR(150) NOT NULL,
                supplier_gstin VARCHAR(30),
                place_of_supply VARCHAR(80),
                supply_type VARCHAR(20) NOT NULL DEFAULT 'intra_state',
                is_gst BOOLEAN NOT NULL DEFAULT TRUE,
                purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
                due_date DATE NOT NULL DEFAULT CURRENT_DATE,
                subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
                item_discount_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
                discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                cgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                sgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                igst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                round_off NUMERIC(12, 2) NOT NULL DEFAULT 0,
                total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                status VARCHAR(30) NOT NULL DEFAULT 'unpaid',
                stock_posted BOOLEAN NOT NULL DEFAULT FALSE,
                notes TEXT,
                cancelled_at TIMESTAMP WITHOUT TIME ZONE,
                cancel_reason TEXT,
                created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                deleted_at TIMESTAMP WITHOUT TIME ZONE,
                created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS ix_purchase_bills_supplier_id ON purchase_bills (supplier_id);
            CREATE INDEX IF NOT EXISTS ix_purchase_bills_purchase_date ON purchase_bills (purchase_date);
            CREATE INDEX IF NOT EXISTS ix_purchase_bills_status ON purchase_bills (status);

            CREATE TABLE IF NOT EXISTS purchase_bill_items (
                id SERIAL PRIMARY KEY,
                purchase_bill_id INTEGER NOT NULL REFERENCES purchase_bills(id) ON DELETE CASCADE,
                product_id INTEGER REFERENCES material_master(id) ON DELETE SET NULL,
                description VARCHAR(255) NOT NULL,
                hsn_code VARCHAR(50) DEFAULT '',
                unit VARCHAR(30) NOT NULL DEFAULT 'pcs',
                quantity NUMERIC(12, 3) NOT NULL DEFAULT 1,
                purchase_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
                discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0,
                discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
                cgst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
                sgst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
                igst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
                cgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                sgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                igst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
                amount NUMERIC(12, 2) NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS ix_purchase_bill_items_bill_id ON purchase_bill_items (purchase_bill_id);
            CREATE INDEX IF NOT EXISTS ix_purchase_bill_items_product_id ON purchase_bill_items (product_id);

            CREATE TABLE IF NOT EXISTS purchase_bill_payments (
                id SERIAL PRIMARY KEY,
                purchase_bill_id INTEGER NOT NULL REFERENCES purchase_bills(id) ON DELETE CASCADE,
                supplier_id INTEGER NOT NULL REFERENCES vendor_master(id) ON DELETE RESTRICT,
                payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
                amount NUMERIC(12, 2) NOT NULL,
                payment_mode VARCHAR(50) NOT NULL DEFAULT 'Bank Transfer',
                reference_no VARCHAR(80),
                notes TEXT,
                created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
                deleted_at TIMESTAMP WITHOUT TIME ZONE
            );
            CREATE INDEX IF NOT EXISTS ix_purchase_bill_payments_bill_id ON purchase_bill_payments (purchase_bill_id);

            -- Stock Movements
            CREATE TABLE IF NOT EXISTS stock_movements (
                id SERIAL PRIMARY KEY,
                product_id INTEGER NOT NULL REFERENCES material_master(id) ON DELETE CASCADE,
                movement_type VARCHAR(30) NOT NULL,
                quantity_change NUMERIC(12, 3) NOT NULL,
                quantity_before NUMERIC(12, 3) NOT NULL DEFAULT 0,
                quantity_after NUMERIC(12, 3) NOT NULL,
                unit_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
                reference_type VARCHAR(40),
                reference_id INTEGER,
                reference_no VARCHAR(80),
                movement_date DATE NOT NULL DEFAULT CURRENT_DATE,
                notes TEXT,
                created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS ix_stock_movements_product_id ON stock_movements (product_id);
            CREATE INDEX IF NOT EXISTS ix_stock_movements_movement_date ON stock_movements (movement_date);
            CREATE INDEX IF NOT EXISTS ix_stock_movements_movement_type ON stock_movements (movement_type);

            -- General Business Expenses (office_expenses)
            ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS vendor_name VARCHAR(150);
            ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
            ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS is_gst_eligible BOOLEAN NOT NULL DEFAULT FALSE;
            ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);
            ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS reference_no VARCHAR(80);
            ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITHOUT TIME ZONE;
            """
        )
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            """
            DROP TABLE IF EXISTS stock_movements;
            DROP TABLE IF EXISTS purchase_bill_payments;
            DROP TABLE IF EXISTS purchase_bill_items;
            DROP TABLE IF EXISTS purchase_bills;
            DROP TABLE IF EXISTS bill_payments;
            """
        )
    )
