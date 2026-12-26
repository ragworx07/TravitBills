from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from src.config import config
from src.data.clients.base_class import Base
from src.data.models.postgres.bill import Bill, BillItem

engine = create_engine(
    config.DATABASE_URL,
    future=True,
    pool_pre_ping=True,
    pool_size=config.DATABASE_POOL_SIZE,
    max_overflow=config.DATABASE_MAX_OVERFLOW,
    pool_recycle=config.DATABASE_POOL_RECYCLE_SECONDS,
    connect_args={"prepare_threshold": None},
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def init_db() -> None:
    # Ensure all model tables are registered on metadata before create_all.
    import src.data.models.postgres  # noqa: F401
    from sqlalchemy import text

    with engine.begin() as conn:
        # Check if tables are already created to avoid 70s+ redundant catalog inspections over remote pooler
        tables_exist = conn.execute(text("SELECT to_regclass('public.users')")).scalar()
        if not tables_exist:
            Base.metadata.create_all(bind=conn)

        # Safe column migrations and table creations for existing databases (batched for speed)
        migrations_sql = """
        ALTER TABLE material_master ADD COLUMN IF NOT EXISTS has_bundle_conversion BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE material_master ADD COLUMN IF NOT EXISTS default_bundle_weight NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE material_master ADD COLUMN IF NOT EXISTS supplier VARCHAR(120) NOT NULL DEFAULT '';
        ALTER TABLE material_logs ADD COLUMN IF NOT EXISTS bill_no VARCHAR(100);
        ALTER TABLE workers ADD COLUMN IF NOT EXISTS wage_options JSON NOT NULL DEFAULT '[]';

        CREATE TABLE IF NOT EXISTS office_settlements (
            id SERIAL PRIMARY KEY,
            amount NUMERIC(12, 2) NOT NULL,
            date DATE NOT NULL,
            payment_mode VARCHAR(50),
            notes TEXT,
            created_by_id INTEGER REFERENCES users(id),
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS site_expenses (
            id SERIAL PRIMARY KEY,
            item_name VARCHAR(120),
            category VARCHAR(80) NOT NULL,
            amount NUMERIC(12, 2) NOT NULL,
            rate NUMERIC(12, 2),
            quantity NUMERIC(12, 3),
            description TEXT,
            bill_url VARCHAR(500),
            date DATE NOT NULL,
            week_start DATE NOT NULL,
            closed_at TIMESTAMP WITH TIME ZONE,
            allocation VARCHAR(20) NOT NULL DEFAULT 'other',
            project_id INTEGER REFERENCES projects(id),
            created_by_id INTEGER REFERENCES users(id),
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        ALTER TABLE site_expenses ADD COLUMN IF NOT EXISTS allocation VARCHAR(20) NOT NULL DEFAULT 'other';
        ALTER TABLE site_expenses ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);

        CREATE TABLE IF NOT EXISTS site_settlements (
            id SERIAL PRIMARY KEY,
            amount NUMERIC(12, 2) NOT NULL,
            date DATE NOT NULL,
            payment_mode VARCHAR(50),
            notes TEXT,
            created_by_id INTEGER REFERENCES users(id),
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        ALTER TABLE audit_logs ALTER COLUMN user_id DROP NOT NULL;
        ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_name VARCHAR(120);
        ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_email VARCHAR(255);
        ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS details TEXT;

        ALTER TABLE project_shareholders ADD COLUMN IF NOT EXISTS city VARCHAR(120);
        ALTER TABLE project_shareholders ADD COLUMN IF NOT EXISTS pincode VARCHAR(12);

        ALTER TABLE bills ALTER COLUMN project_id DROP NOT NULL;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS custom_project_name VARCHAR(150);
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(12, 2) DEFAULT 0;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(12, 2) DEFAULT 0;

        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(50) DEFAULT '995411';
        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS cgst_rate NUMERIC(5, 2) DEFAULT 2.5;
        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS sgst_rate NUMERIC(5, 2) DEFAULT 2.5;
        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(12, 2) DEFAULT 0;
        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(12, 2) DEFAULT 0;

        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_composite_value_per_sqft NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_land_factor NUMERIC(8, 4) NOT NULL DEFAULT 1;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_gst_percent NUMERIC(6, 2) NOT NULL DEFAULT 5;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_registration_value_percent NUMERIC(6, 2) NOT NULL DEFAULT 4;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_construction_cost_per_sqft NUMERIC(12, 2) NOT NULL DEFAULT 0;

        ALTER TABLE project_shareholders ADD COLUMN IF NOT EXISTS legal_charges NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE shareholder_payments ADD COLUMN IF NOT EXISTS purpose VARCHAR(30) NOT NULL DEFAULT 'construction';
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS gst_only BOOLEAN NOT NULL DEFAULT FALSE;

        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_slab1_upto NUMERIC(14, 2) NOT NULL DEFAULT 5000000;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_slab2_upto NUMERIC(14, 2) NOT NULL DEFAULT 30000000;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_slab1_gst_percent NUMERIC(6, 2) NOT NULL DEFAULT 6;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_slab2_gst_percent NUMERIC(6, 2) NOT NULL DEFAULT 7;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_slab1_registration_percent NUMERIC(6, 2) NOT NULL DEFAULT 6;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_slab2_registration_percent NUMERIC(6, 2) NOT NULL DEFAULT 7;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_legal_charges NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_gst_percent NUMERIC(6, 2) NOT NULL DEFAULT 5;
        ALTER TABLE projects ALTER COLUMN govt_new_gst_percent SET DEFAULT 5;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_reg_upto_50l_percent NUMERIC(6, 2) NOT NULL DEFAULT 6;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_reg_upto_3cr_percent NUMERIC(6, 2) NOT NULL DEFAULT 7;
        ALTER TABLE projects ADD COLUMN IF NOT EXISTS govt_new_reg_above_3cr_percent NUMERIC(6, 2) NOT NULL DEFAULT 9;

        CREATE TABLE IF NOT EXISTS labour_incharge_limits (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            vendor_id INTEGER NOT NULL REFERENCES vendor_master(id) ON DELETE CASCADE,
            limit_amount NUMERIC(12, 2) NOT NULL,
            created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT uq_labour_incharge_limits_project_vendor UNIQUE (project_id, vendor_id)
        );
        CREATE INDEX IF NOT EXISTS ix_labour_incharge_limits_project_id ON labour_incharge_limits (project_id);
        CREATE INDEX IF NOT EXISTS ix_labour_incharge_limits_vendor_id ON labour_incharge_limits (vendor_id);

        -- General Billing, Inventory & Finance ERP Schema Extensions
        ALTER TABLE clients ADD COLUMN IF NOT EXISTS state_code VARCHAR(5);
        ALTER TABLE clients ADD COLUMN IF NOT EXISTS pan_number VARCHAR(20);
        ALTER TABLE clients ADD COLUMN IF NOT EXISTS opening_balance NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE clients ADD COLUMN IF NOT EXISTS credit_limit NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE clients ADD COLUMN IF NOT EXISTS payment_terms_days INTEGER NOT NULL DEFAULT 30;
        ALTER TABLE clients ADD COLUMN IF NOT EXISTS notes TEXT;
        ALTER TABLE clients ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;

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
        ALTER TABLE material_master ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITHOUT TIME ZONE;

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

        ALTER TABLE bills ADD COLUMN IF NOT EXISTS doc_type VARCHAR(30) NOT NULL DEFAULT 'gst_tax_invoice';
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS is_gst BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS party_gstin VARCHAR(30);
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS place_of_supply VARCHAR(80);
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS supply_type VARCHAR(20) NOT NULL DEFAULT 'intra_state';
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS item_discount_total NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS invoice_discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS round_off NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS reference_no VARCHAR(80);
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS terms_and_conditions TEXT;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS stock_posted BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP WITHOUT TIME ZONE;
        ALTER TABLE bills ADD COLUMN IF NOT EXISTS cancel_reason TEXT;

        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS product_id INTEGER REFERENCES material_master(id) ON DELETE SET NULL;
        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS unit VARCHAR(30) NOT NULL DEFAULT 'pcs';
        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0;
        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0;
        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS igst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0;
        ALTER TABLE bill_items ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;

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

        ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS vendor_name VARCHAR(150);
        ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
        ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS is_gst_eligible BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(50);
        ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS reference_no VARCHAR(80);
        ALTER TABLE office_expenses ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITHOUT TIME ZONE;

        CREATE INDEX IF NOT EXISTS ix_stock_movements_ref ON stock_movements (reference_type, reference_id);
        CREATE INDEX IF NOT EXISTS ix_purchase_bill_payments_supplier_id ON purchase_bill_payments (supplier_id);
        CREATE INDEX IF NOT EXISTS ix_purchase_bill_payments_payment_date ON purchase_bill_payments (payment_date);
        CREATE INDEX IF NOT EXISTS ix_purchase_bills_supplier_invoice_no ON purchase_bills (supplier_invoice_no);
        CREATE INDEX IF NOT EXISTS ix_audit_logs_table_record_ts ON audit_logs (table_name, record_id, timestamp DESC);
        """

        conn.execute(text(migrations_sql))


def get_db():
    db = SessionLocal()
    try:
        yield db
    except BaseException:
        # Release row locks immediately when a request fails part-way through.
        db.rollback()
        raise
    finally:
        db.close()
