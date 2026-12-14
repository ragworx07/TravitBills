from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy.orm import Session

from src.data.models.postgres.attendance_log import AttendanceLog
from src.data.models.postgres.audit_log import AuditLog
from src.data.models.postgres.bill import Bill, BillItem
from src.data.models.postgres.client import Client
from src.data.models.postgres.enums import AttendanceStatus, PaymentStatus, PaymentType, ProjectStatus
from src.data.models.postgres.expense_log import ExpenseLog
from src.data.models.postgres.expense_master import ExpenseMaster
from src.data.models.postgres.labor_log import LaborLog
from src.data.models.postgres.labour_incharge_limit import LabourInchargeLimit
from src.data.models.postgres.material_log import MaterialLog
from src.data.models.postgres.material_master import MaterialMaster
from src.data.models.postgres.note import Note
from src.data.models.postgres.office_expense import OfficeExpense
from src.data.models.postgres.office_settlement import OfficeSettlement
from src.data.models.postgres.payment_log import PaymentLog
from src.data.models.postgres.project import Project
from src.data.models.postgres.project_file_folder import ProjectFileFolder
from src.data.models.postgres.project_milestone import ProjectMilestone
from src.data.models.postgres.project_shareholder import ProjectShareholder
from src.data.models.postgres.project_supervisor import ProjectSupervisor
from src.data.models.postgres.shareholder_payment import ShareholderPayment
from src.data.models.postgres.shareholder_payment_schedule import ShareholderPaymentSchedule
from src.data.models.postgres.site_expense import SiteExpense
from src.data.models.postgres.site_settlement import SiteSettlement
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.data.models.postgres.vendor_master import VendorMaster
from src.data.models.postgres.vendor_transaction import VendorTransaction
from src.data.models.postgres.work_report import WorkReport
from src.data.models.postgres.worker import Worker

logger = logging.getLogger(__name__)

DEMO_SEED_SETTING_KEY = "demo_data_seeded"


def _week_start(value: date) -> date:
    return value - timedelta(days=value.weekday())


def _get_or_create_material_master(db: Session, **kwargs) -> MaterialMaster:
    existing = db.query(MaterialMaster).filter(MaterialMaster.name == kwargs["name"]).first()
    if existing:
        return existing
    item = MaterialMaster(**kwargs)
    db.add(item)
    db.flush()
    return item


def _get_or_create_expense_master(db: Session, name: str) -> ExpenseMaster:
    existing = db.query(ExpenseMaster).filter(ExpenseMaster.name == name).first()
    if existing:
        return existing
    item = ExpenseMaster(name=name, active=True)
    db.add(item)
    db.flush()
    return item


def _get_or_create_vendor(db: Session, **kwargs) -> VendorMaster:
    existing = db.query(VendorMaster).filter(VendorMaster.name == kwargs["name"]).first()
    if existing:
        return existing
    item = VendorMaster(**kwargs)
    db.add(item)
    db.flush()
    return item


def _get_or_create_worker(db: Session, **kwargs) -> Worker:
    existing = db.query(Worker).filter(Worker.name == kwargs["name"]).first()
    if existing:
        return existing
    item = Worker(**kwargs)
    db.add(item)
    db.flush()
    return item


def seed_demo_data_if_empty(db: Session, force: bool = False) -> bool:
    """Populate realistic sample records across all ERP modules when the workspace is empty."""
    marker = db.query(SystemSetting).filter(SystemSetting.key == DEMO_SEED_SETTING_KEY).first()
    if marker and not force:
        return False

    has_domain_data = (
        db.query(Project.id).first() is not None
        or db.query(Client.id).first() is not None
        or db.query(Bill.id).first() is not None
    )
    if has_domain_data and not force:
        if not marker:
            db.add(
                SystemSetting(
                    key=DEMO_SEED_SETTING_KEY,
                    value={"seeded": False, "reason": "existing_data"},
                )
            )
            db.commit()
        return False

    today = date.today()
    now_utc = datetime.now(timezone.utc)
    this_week = _week_start(today)
    last_week = this_week - timedelta(days=7)

    admin_user = (
        db.query(User)
        .filter(User.is_active == True, User.role.in_(["owner", "administrator"]))  # noqa: E712
        .order_by(User.id.asc())
        .first()
    ) or db.query(User).order_by(User.id.asc()).first()
    admin_user_id = admin_user.id if admin_user else None

    # 1. Master Catalogs: Materials, Expenses, Vendors/Incharges, Workers
    _get_or_create_material_master(
        db,
        name="OPC 53 Grade Cement",
        supplier="Sri Lakshmi Building Supplies",
        unit="Bags",
        default_unit_cost=395.00,
        active=True,
        has_bundle_conversion=False,
    )
    _get_or_create_material_master(
        db,
        name="TMT Steel Fe500D 12mm",
        supplier="Apex Steel & Cement Traders",
        unit="MT",
        default_unit_cost=62500.00,
        active=True,
        has_bundle_conversion=True,
        default_bundle_weight=100.00,
    )
    _get_or_create_material_master(
        db,
        name="River Sand (Washed)",
        supplier="Sri Lakshmi Building Supplies",
        unit="CFT",
        default_unit_cost=68.00,
        active=True,
        has_bundle_conversion=False,
    )
    _get_or_create_material_master(
        db,
        name="Crushed Blue Metal 20mm",
        supplier="Sri Lakshmi Building Supplies",
        unit="CFT",
        default_unit_cost=52.00,
        active=True,
        has_bundle_conversion=False,
    )
    _get_or_create_material_master(
        db,
        name="AAC Blocks 200mm",
        supplier="Apex Steel & Cement Traders",
        unit="Nos",
        default_unit_cost=64.00,
        active=True,
        has_bundle_conversion=False,
    )

    for cat in (
        "Site Electricity & Water",
        "Equipment Rental",
        "Site Security & Housekeeping",
        "Fuel & Generator",
        "Statutory & Inspection Fees",
    ):
        _get_or_create_expense_master(db, cat)

    vendor_lakshmi = _get_or_create_vendor(
        db,
        name="Sri Lakshmi Building Supplies",
        party_type="material_vendor",
        work_field="Cement, Sand & Aggregates",
        phone="9840112233",
        address="42 GST Road, Guindy, Chennai",
        active=True,
    )
    vendor_apex = _get_or_create_vendor(
        db,
        name="Apex Steel & Cement Traders",
        party_type="material_vendor",
        work_field="TMT Steel & AAC Blocks",
        phone="9840223344",
        address="18 Industrial Estate, Ambattur, Chennai",
        active=True,
    )
    incharge_ramesh = _get_or_create_vendor(
        db,
        name="Ramesh Masonry Contractors",
        party_type="labour_incharge",
        work_field="RCC, Masonry & Plastering",
        phone="9840334455",
        address="14 Velachery Main Road, Chennai",
        active=True,
    )
    incharge_karthik = _get_or_create_vendor(
        db,
        name="Karthik MEP & Finishing",
        party_type="labour_incharge",
        work_field="Electrical, Plumbing & Tiling",
        phone="9840445566",
        address="77 Anna Nagar West, Chennai",
        active=True,
    )

    w_mason = _get_or_create_worker(
        db, name="Murugan K", role="Head Mason", daily_wage=1150.00, active=True, wage_options=[1150, 1250]
    )
    w_bender = _get_or_create_worker(
        db, name="Selvam R", role="Bar Bender", daily_wage=1050.00, active=True, wage_options=[1000, 1050]
    )
    w_carpenter = _get_or_create_worker(
        db, name="Arjun D", role="Shuttering Carpenter", daily_wage=1100.00, active=True, wage_options=[1100, 1200]
    )
    w_electrician = _get_or_create_worker(
        db, name="Vignesh S", role="Site Electrician", daily_wage=1000.00, active=True, wage_options=[950, 1000]
    )
    w_helper = _get_or_create_worker(
        db, name="Kumar P", role="Site Helper", daily_wage=680.00, active=True, wage_options=[650, 680]
    )

    # 2. Clients (Customers / Landowners)
    c1 = Client(
        name="Srinivasan Iyer",
        company_name="Lakshmi Heritage Lands",
        phone="9841010101",
        alternate_phone="044-24981122",
        email="srinivasan@lakshmiheritage.in",
        address_line1="12 Boat Club Road, RA Puram",
        city="Chennai",
        state="Tamil Nadu",
        pincode="600028",
        gst_number="33AABCL1234A1Z5",
    )
    c2 = Client(
        name="Meenakshi Sundaram",
        company_name="Sundaram Residency Trust",
        phone="9841020202",
        email="meenakshi@sundaramtrust.in",
        address_line1="88 Besant Avenue, Adyar",
        city="Chennai",
        state="Tamil Nadu",
        pincode="600020",
        gst_number="33AABCS5678B1Z2",
    )
    c3 = Client(
        name="Prakash Rajendran",
        company_name="Rajendran Commercial Holdings",
        phone="9842230303",
        email="prakash@rajendranholdings.in",
        address_line1="45 Avinashi Road, Peelamedu",
        city="Coimbatore",
        state="Tamil Nadu",
        pincode="641004",
        gst_number="33AABCR9012C1Z9",
    )
    db.add_all([c1, c2, c3])
    db.flush()

    # 3. Projects (Cost Centers / Jobs)
    p1 = Project(
        client_id=c1.id,
        project_name="Kaveri Heights Redevelopment",
        description="Stilt + 4 residential JV apartment redevelopment with 8 premium units.",
        location="RA Puram, Chennai",
        start_date=today - timedelta(days=120),
        expected_end_date=today + timedelta(days=180),
        estimated_cost=28500000.00,
        construction_sqft=12000.00,
        construction_rate_per_sqft=3100.00,
        govt_composite_value_per_sqft=4800.00,
        govt_land_factor=0.55,
        govt_gst_percent=5.00,
        govt_registration_value_percent=4.00,
        govt_construction_cost_per_sqft=2200.00,
        govt_new_gst_percent=5.00,
        govt_new_legal_charges=45000.00,
        status=ProjectStatus.ONGOING,
        supervisor_id=admin_user_id,
        existing_shareholders_count=1,
        new_shareholders_count=2,
    )
    p2 = Project(
        client_id=c2.id,
        project_name="Emerald Courtyard Villas",
        description="Boutique 4-villa residential redevelopment with solar & rainwater harvesting.",
        location="Adyar, Chennai",
        start_date=today - timedelta(days=65),
        expected_end_date=today + timedelta(days=240),
        estimated_cost=19200000.00,
        construction_sqft=8200.00,
        construction_rate_per_sqft=3350.00,
        govt_composite_value_per_sqft=5200.00,
        govt_land_factor=0.50,
        govt_gst_percent=5.00,
        govt_registration_value_percent=4.00,
        govt_construction_cost_per_sqft=2400.00,
        govt_new_gst_percent=5.00,
        govt_new_legal_charges=40000.00,
        status=ProjectStatus.ONGOING,
        supervisor_id=admin_user_id,
        existing_shareholders_count=1,
        new_shareholders_count=1,
    )
    p3 = Project(
        client_id=c3.id,
        project_name="Lotus Arcade Commercial",
        description="Completed 3-floor boutique retail and office complex handover.",
        location="Peelamedu, Coimbatore",
        start_date=today - timedelta(days=320),
        expected_end_date=today - timedelta(days=15),
        estimated_cost=15600000.00,
        construction_sqft=6800.00,
        construction_rate_per_sqft=2950.00,
        govt_composite_value_per_sqft=4400.00,
        govt_land_factor=0.60,
        govt_gst_percent=5.00,
        govt_registration_value_percent=4.00,
        govt_construction_cost_per_sqft=2100.00,
        govt_new_gst_percent=5.00,
        govt_new_legal_charges=35000.00,
        status=ProjectStatus.COMPLETED,
        supervisor_id=admin_user_id,
        existing_shareholders_count=1,
        new_shareholders_count=1,
    )
    db.add_all([p1, p2, p3])
    db.flush()

    if admin_user_id:
        for proj in (p1, p2, p3):
            db.add(ProjectSupervisor(project_id=proj.id, supervisor_id=admin_user_id))

        for proj in (p1, p2):
            f_drawings = ProjectFileFolder(
                project_id=proj.id, name="Architectural Drawings", created_by_id=admin_user_id
            )
            f_boq = ProjectFileFolder(
                project_id=proj.id, name="Structural & BOQ", created_by_id=admin_user_id
            )
            f_photos = ProjectFileFolder(
                project_id=proj.id, name="Site Inspection Photos", created_by_id=admin_user_id
            )
            db.add_all([f_drawings, f_boq, f_photos])

    # 4. JV Shareholders, Payment Schedules, Receipts & Project Payment Logs
    sh1 = ProjectShareholder(
        project_id=p1.id,
        name="Srinivasan Iyer (Landowner)",
        company_name="AABPI1122K",
        phone="9841010101",
        address="12 Boat Club Road, RA Puram",
        city="Chennai",
        pincode="600028",
        is_existing_shareholder=True,
        existing_area=2400,
        existing_uds=1200,
        free_cost_area=2100,
        new_area=2400,
        new_uds=1200,
        additional_sqft=300,
        rate_per_sqft=3100,
        legal_charges=25000,
        due_amount=930000.00,
    )
    sh2 = ProjectShareholder(
        project_id=p1.id,
        name="Anand Krishnan",
        company_name="ABCPK4455M",
        phone="9840987654",
        address="24 Karpagam Avenue",
        city="Chennai",
        pincode="600028",
        is_existing_shareholder=False,
        new_area=1850,
        new_uds=740,
        rate_per_sqft=6800,
        legal_charges=45000,
        due_amount=12580000.00,
    )
    sh3 = ProjectShareholder(
        project_id=p1.id,
        name="Divya Natarajan",
        company_name="ADFPN7788R",
        phone="9840876543",
        address="5 Gandhi Nagar, Adyar",
        city="Chennai",
        pincode="600020",
        is_existing_shareholder=False,
        new_area=1650,
        new_uds=660,
        rate_per_sqft=6800,
        legal_charges=45000,
        due_amount=11220000.00,
    )
    sh4 = ProjectShareholder(
        project_id=p2.id,
        name="Meenakshi Sundaram (Landowner)",
        company_name="AAETS3344P",
        phone="9841020202",
        address="88 Besant Avenue, Adyar",
        city="Chennai",
        pincode="600020",
        is_existing_shareholder=True,
        existing_area=2200,
        existing_uds=1100,
        free_cost_area=2000,
        new_area=2200,
        new_uds=1100,
        additional_sqft=200,
        rate_per_sqft=3350,
        legal_charges=25000,
        due_amount=670000.00,
    )
    sh5 = ProjectShareholder(
        project_id=p2.id,
        name="Vikramaditya Menon",
        company_name="AEGPM9900Q",
        phone="9840765432",
        address="9 Harrington Road, Chetpet",
        city="Chennai",
        pincode="600031",
        is_existing_shareholder=False,
        new_area=2100,
        new_uds=880,
        rate_per_sqft=7200,
        legal_charges=40000,
        due_amount=15120000.00,
    )
    sh6 = ProjectShareholder(
        project_id=p3.id,
        name="Prakash Rajendran (Landowner)",
        company_name="AABPR5511L",
        phone="9842230303",
        address="45 Avinashi Road, Peelamedu",
        city="Coimbatore",
        pincode="641004",
        is_existing_shareholder=True,
        existing_area=3200,
        existing_uds=1600,
        free_cost_area=2900,
        new_area=3200,
        new_uds=1600,
        additional_sqft=300,
        rate_per_sqft=2950,
        legal_charges=35000,
        due_amount=885000.00,
    )
    db.add_all([sh1, sh2, sh3, sh4, sh5, sh6])
    db.flush()

    db.add_all(
        [
            ShareholderPaymentSchedule(
                project_id=p1.id,
                shareholder_id=sh2.id,
                installment_no=1,
                amount=3145000.00,
                percentage=25.00,
                due_date=today - timedelta(days=60),
                remarks="Booking & Plinth Level",
            ),
            ShareholderPaymentSchedule(
                project_id=p1.id,
                shareholder_id=sh2.id,
                installment_no=2,
                amount=3145000.00,
                percentage=25.00,
                due_date=today - timedelta(days=12),
                remarks="Second Slab Casting (Overdue Follow-up)",
            ),
            ShareholderPaymentSchedule(
                project_id=p1.id,
                shareholder_id=sh2.id,
                installment_no=3,
                amount=3145000.00,
                percentage=25.00,
                due_date=today + timedelta(days=25),
                remarks="Brickwork & Plastering Stage",
            ),
            ShareholderPaymentSchedule(
                project_id=p1.id,
                shareholder_id=sh3.id,
                installment_no=1,
                amount=2805000.00,
                percentage=25.00,
                due_date=today - timedelta(days=40),
                remarks="Booking Advance",
            ),
            ShareholderPaymentSchedule(
                project_id=p1.id,
                shareholder_id=sh3.id,
                installment_no=2,
                amount=2805000.00,
                percentage=25.00,
                due_date=today + timedelta(days=10),
                remarks="Roof Slab Milestone",
            ),
            ShareholderPaymentSchedule(
                project_id=p2.id,
                shareholder_id=sh5.id,
                installment_no=1,
                amount=3780000.00,
                percentage=25.00,
                due_date=today - timedelta(days=30),
                remarks="Foundation & Plinth Release",
            ),
            ShareholderPaymentSchedule(
                project_id=p2.id,
                shareholder_id=sh5.id,
                installment_no=2,
                amount=3780000.00,
                percentage=25.00,
                due_date=today - timedelta(days=5),
                remarks="First Floor Slab Due",
            ),
        ]
    )

    db.add_all(
        [
            ShareholderPayment(
                project_id=p1.id,
                shareholder_id=sh1.id,
                payment_date=today - timedelta(days=45),
                amount=500000.00,
                payment_mode="NEFT",
                purpose="construction",
                notes="Additional area part payment",
            ),
            ShareholderPayment(
                project_id=p1.id,
                shareholder_id=sh2.id,
                payment_date=today - timedelta(days=55),
                amount=3145000.00,
                payment_mode="RTGS",
                purpose="construction",
                notes="Installment 1 received",
            ),
            ShareholderPayment(
                project_id=p1.id,
                shareholder_id=sh2.id,
                payment_date=today - timedelta(days=10),
                amount=1500000.00,
                payment_mode="Cheque",
                purpose="construction",
                notes="Part payment against Slab 2",
            ),
            ShareholderPayment(
                project_id=p1.id,
                shareholder_id=sh2.id,
                payment_date=today - timedelta(days=10),
                amount=157250.00,
                payment_mode="UPI",
                purpose="gst",
                notes="5% GST remittance",
            ),
            ShareholderPayment(
                project_id=p1.id,
                shareholder_id=sh3.id,
                payment_date=today - timedelta(days=36),
                amount=2805000.00,
                payment_mode="RTGS",
                purpose="construction",
                notes="Booking installment received",
            ),
            ShareholderPayment(
                project_id=p2.id,
                shareholder_id=sh5.id,
                payment_date=today - timedelta(days=25),
                amount=3780000.00,
                payment_mode="NEFT",
                purpose="construction",
                notes="Foundation installment",
            ),
            ShareholderPayment(
                project_id=p3.id,
                shareholder_id=sh6.id,
                payment_date=today - timedelta(days=20),
                amount=885000.00,
                payment_mode="RTGS",
                purpose="construction",
                notes="Final handover settlement",
            ),
        ]
    )

    db.add_all(
        [
            PaymentLog(
                project_id=p1.id,
                payment_type=PaymentType.ADVANCE,
                amount=2500000.00,
                payment_mode="RTGS",
                due_date=today - timedelta(days=90),
                received_date=today - timedelta(days=88),
                status=PaymentStatus.RECEIVED,
                notes="Initial mobilization milestone",
            ),
            PaymentLog(
                project_id=p1.id,
                payment_type=PaymentType.RUNNING,
                amount=1850000.00,
                payment_mode="NEFT",
                due_date=today - timedelta(days=14),
                status=PaymentStatus.OVERDUE,
                notes="Third slab running bill pending",
            ),
            PaymentLog(
                project_id=p2.id,
                payment_type=PaymentType.ADVANCE,
                amount=1800000.00,
                payment_mode="NEFT",
                due_date=today - timedelta(days=50),
                received_date=today - timedelta(days=48),
                status=PaymentStatus.RECEIVED,
                notes="Villa site mobilization",
            ),
            PaymentLog(
                project_id=p2.id,
                payment_type=PaymentType.RUNNING,
                amount=1450000.00,
                payment_mode="RTGS",
                due_date=today + timedelta(days=7),
                status=PaymentStatus.PENDING,
                notes="Superstructure running bill",
            ),
            PaymentLog(
                project_id=p3.id,
                payment_type=PaymentType.FINAL,
                amount=2200000.00,
                payment_mode="RTGS",
                due_date=today - timedelta(days=18),
                received_date=today - timedelta(days=16),
                status=PaymentStatus.RECEIVED,
                notes="Final completion certificate release",
            ),
        ]
    )

    # 5. GST Sales Invoices (Bills + BillItems)
    b1 = Bill(
        bill_number="INV-2026-0001",
        project_id=p1.id,
        shareholder_id=sh2.id,
        bill_date=today - timedelta(days=56),
        due_date=today - timedelta(days=42),
        client_name=sh2.name,
        company_name=sh2.company_name,
        billing_address=sh2.address,
        billing_city=sh2.city,
        billing_pincode=sh2.pincode,
        seal_type="developers",
        subtotal=3000000.00,
        cgst_amount=75000.00,
        sgst_amount=75000.00,
        tax_amount=150000.00,
        discount_amount=0.00,
        total_amount=3150000.00,
        paid_amount=3150000.00,
        status="paid",
        notes="Plinth & First Slab Residential Construction Billing",
        gst_only=False,
    )
    b1.items = [
        BillItem(
            description="Sub-structure & Plinth Beam Execution",
            hsn_code="995411",
            cgst_rate=2.5,
            sgst_rate=2.5,
            cgst_amount=45000.00,
            sgst_amount=45000.00,
            quantity=1,
            rate=1800000.00,
            amount=1800000.00,
        ),
        BillItem(
            description="First Floor RCC Column & Slab",
            hsn_code="995411",
            cgst_rate=2.5,
            sgst_rate=2.5,
            cgst_amount=30000.00,
            sgst_amount=30000.00,
            quantity=1,
            rate=1200000.00,
            amount=1200000.00,
        ),
    ]

    b2 = Bill(
        bill_number="INV-2026-0002",
        project_id=p1.id,
        shareholder_id=sh2.id,
        bill_date=today - timedelta(days=15),
        due_date=today - timedelta(days=2),
        client_name=sh2.name,
        company_name=sh2.company_name,
        billing_address=sh2.address,
        billing_city=sh2.city,
        billing_pincode=sh2.pincode,
        seal_type="developers",
        subtotal=2000000.00,
        cgst_amount=50000.00,
        sgst_amount=50000.00,
        tax_amount=100000.00,
        discount_amount=0.00,
        total_amount=2100000.00,
        paid_amount=1500000.00,
        status="partial",
        notes="Second Slab & Masonry Stage Invoice",
        gst_only=False,
    )
    b2.items = [
        BillItem(
            description="Second Floor RCC Slab & Masonry",
            hsn_code="995411",
            cgst_rate=2.5,
            sgst_rate=2.5,
            cgst_amount=50000.00,
            sgst_amount=50000.00,
            quantity=1,
            rate=2000000.00,
            amount=2000000.00,
        ),
    ]

    b3 = Bill(
        bill_number="INV-2026-0003",
        project_id=p2.id,
        shareholder_id=sh5.id,
        bill_date=today - timedelta(days=8),
        due_date=today + timedelta(days=7),
        client_name=sh5.name,
        company_name=sh5.company_name,
        billing_address=sh5.address,
        billing_city=sh5.city,
        billing_pincode=sh5.pincode,
        seal_type="developers",
        subtotal=1800000.00,
        cgst_amount=45000.00,
        sgst_amount=45000.00,
        tax_amount=90000.00,
        discount_amount=0.00,
        total_amount=1890000.00,
        paid_amount=0.00,
        status="unpaid",
        notes="Villa Superstructure Progress Billing",
        gst_only=False,
    )
    b3.items = [
        BillItem(
            description="Villa Ground & First Floor Structural Works",
            hsn_code="995411",
            cgst_rate=2.5,
            sgst_rate=2.5,
            cgst_amount=45000.00,
            sgst_amount=45000.00,
            quantity=1,
            rate=1800000.00,
            amount=1800000.00,
        ),
    ]

    b4 = Bill(
        bill_number="INV-2026-0004",
        project_id=p3.id,
        shareholder_id=sh6.id,
        bill_date=today - timedelta(days=22),
        due_date=today - timedelta(days=15),
        client_name=sh6.name,
        company_name=sh6.company_name,
        billing_address=sh6.address,
        billing_city=sh6.city,
        billing_pincode=sh6.pincode,
        seal_type="developers",
        subtotal=850000.00,
        cgst_amount=76500.00,
        sgst_amount=76500.00,
        tax_amount=153000.00,
        discount_amount=0.00,
        total_amount=1003000.00,
        paid_amount=1003000.00,
        status="paid",
        notes="Commercial Handover GST Invoice (18%)",
        gst_only=True,
    )
    b4.items = [
        BillItem(
            description="Commercial Facade & MEP Handover Works",
            hsn_code="995412",
            cgst_rate=9.0,
            sgst_rate=9.0,
            cgst_amount=76500.00,
            sgst_amount=76500.00,
            quantity=1,
            rate=850000.00,
            amount=850000.00,
        ),
    ]
    db.add_all([b1, b2, b3, b4])
    db.flush()

    # 6. Material Logs, Labour Limits, Labor Logs, Attendance, Vendor Transactions, Work Reports
    db.add_all(
        [
            MaterialLog(
                project_id=p1.id,
                vendor_id=vendor_lakshmi.id,
                material_name="OPC 53 Grade Cement",
                quantity=650,
                unit="Bags",
                unit_cost=395.00,
                supplier=vendor_lakshmi.name,
                work_remarks="Second slab concrete batching",
                gst_percent=28.00,
                transport_cost=4500.00,
                bill_no="SLB-2026-410",
                date=today - timedelta(days=18),
            ),
            MaterialLog(
                project_id=p1.id,
                vendor_id=vendor_apex.id,
                material_name="TMT Steel Fe500D 12mm",
                quantity=14.5,
                unit="MT",
                unit_cost=62500.00,
                supplier=vendor_apex.name,
                work_remarks="Slab & beam reinforcement",
                gst_percent=18.00,
                transport_cost=8200.00,
                bill_no="ASC-2026-119",
                date=today - timedelta(days=24),
            ),
            MaterialLog(
                project_id=p1.id,
                vendor_id=vendor_lakshmi.id,
                material_name="River Sand (Washed)",
                quantity=1800,
                unit="CFT",
                unit_cost=68.00,
                supplier=vendor_lakshmi.name,
                work_remarks="Brickwork mortar & plastering",
                total_cft=1800,
                rate_per_cft=68,
                no_of_loads=4,
                gst_percent=5.00,
                transport_cost=3200.00,
                bill_no="SLB-2026-432",
                date=today - timedelta(days=6),
            ),
            MaterialLog(
                project_id=p2.id,
                vendor_id=vendor_apex.id,
                material_name="AAC Blocks 200mm",
                quantity=4200,
                unit="Nos",
                unit_cost=64.00,
                supplier=vendor_apex.name,
                work_remarks="Ground floor partition walls",
                gst_percent=12.00,
                transport_cost=5500.00,
                bill_no="ASC-2026-144",
                date=today - timedelta(days=11),
            ),
            MaterialLog(
                project_id=p2.id,
                vendor_id=vendor_lakshmi.id,
                material_name="Crushed Blue Metal 20mm",
                quantity=1200,
                unit="CFT",
                unit_cost=52.00,
                supplier=vendor_lakshmi.name,
                work_remarks="Footing & grade slab PCC",
                total_cft=1200,
                rate_per_cft=52,
                no_of_loads=3,
                gst_percent=5.00,
                transport_cost=2800.00,
                bill_no="SLB-2026-399",
                date=today - timedelta(days=29),
            ),
            MaterialLog(
                project_id=p3.id,
                vendor_id=vendor_apex.id,
                material_name="OPC 53 Grade Cement",
                quantity=320,
                unit="Bags",
                unit_cost=390.00,
                supplier=vendor_apex.name,
                work_remarks="Final flooring & parapet finishing",
                gst_percent=28.00,
                transport_cost=2500.00,
                bill_no="ASC-2026-089",
                date=today - timedelta(days=34),
            ),
        ]
    )

    db.add_all(
        [
            LabourInchargeLimit(project_id=p1.id, vendor_id=incharge_ramesh.id, limit_amount=1200000.00),
            LabourInchargeLimit(project_id=p2.id, vendor_id=incharge_karthik.id, limit_amount=850000.00),
        ]
    )

    db.add_all(
        [
            LaborLog(
                project_id=p1.id,
                vendor_id=incharge_ramesh.id,
                date=today - timedelta(days=14),
                labour_type="Masonry & Bar Bending",
                labour_count=18,
                wage_per_head=950.00,
                overtime_cost=3200.00,
                total_wage=20300.00,
                remarks="Second floor column & beam shuttering",
            ),
            LaborLog(
                project_id=p1.id,
                vendor_id=incharge_ramesh.id,
                date=today - timedelta(days=4),
                labour_type="Blockwork & Curing",
                labour_count=14,
                wage_per_head=900.00,
                overtime_cost=1500.00,
                total_wage=14100.00,
                remarks="First floor external wall masonry",
            ),
            LaborLog(
                project_id=p2.id,
                vendor_id=incharge_karthik.id,
                date=today - timedelta(days=9),
                labour_type="Electrical Conduiting",
                labour_count=8,
                wage_per_head=1000.00,
                overtime_cost=1200.00,
                total_wage=9200.00,
                remarks="Villa 1 & 2 slab conduiting",
            ),
            LaborLog(
                project_id=p3.id,
                vendor_id=incharge_karthik.id,
                date=today - timedelta(days=27),
                labour_type="Final Painting & Handover Clean-up",
                labour_count=10,
                wage_per_head=850.00,
                overtime_cost=0.00,
                total_wage=8500.00,
                remarks="Completed retail unit touch-ups",
            ),
        ]
    )

    for offset, status_val in ((2, AttendanceStatus.PRESENT), (1, AttendanceStatus.PRESENT)):
        att_date = today - timedelta(days=offset)
        db.add_all(
            [
                AttendanceLog(
                    worker_id=w_mason.id,
                    project_id=p1.id,
                    date=att_date,
                    status=status_val,
                    work_done="External brick masonry",
                    overtime_hours=1.5 if offset == 2 else 0,
                ),
                AttendanceLog(
                    worker_id=w_bender.id,
                    project_id=p1.id,
                    date=att_date,
                    status=status_val,
                    work_done="Staircase & beam stirrups",
                    overtime_hours=1.0 if offset == 1 else 0,
                ),
                AttendanceLog(
                    worker_id=w_carpenter.id,
                    project_id=p1.id,
                    date=att_date,
                    status=AttendanceStatus.HALF_DAY if offset == 1 else AttendanceStatus.PRESENT,
                    work_done="Beam soffit shuttering",
                    overtime_hours=0,
                ),
                AttendanceLog(
                    worker_id=w_electrician.id,
                    project_id=p2.id,
                    date=att_date,
                    status=status_val,
                    work_done="DB box & concealed piping",
                    overtime_hours=0,
                ),
                AttendanceLog(
                    worker_id=w_helper.id,
                    project_id=p2.id,
                    date=att_date,
                    status=AttendanceStatus.ABSENT if offset == 2 else AttendanceStatus.PRESENT,
                    work_done="Material shifting & curing",
                    overtime_hours=0,
                ),
            ]
        )

    vt_lakshmi = VendorTransaction(
        project_id=p1.id,
        vendor_id=vendor_lakshmi.id,
        payment_date=today - timedelta(days=12),
        amount=350000.00,
        round_off=0.00,
        payment_mode="NEFT",
        notes="Part settlement against cement & sand bills",
    )
    vt_apex = VendorTransaction(
        project_id=p1.id,
        vendor_id=vendor_apex.id,
        payment_date=today - timedelta(days=20),
        amount=800000.00,
        round_off=0.00,
        payment_mode="RTGS",
        notes="TMT 12mm steel consignment settlement",
    )
    vt_ramesh = VendorTransaction(
        project_id=p1.id,
        vendor_id=incharge_ramesh.id,
        payment_date=today - timedelta(days=3),
        amount=150000.00,
        round_off=0.00,
        payment_mode="Bank Transfer",
        notes="Bi-weekly masonry labour advance",
    )
    vt_karthik = VendorTransaction(
        project_id=p2.id,
        vendor_id=incharge_karthik.id,
        payment_date=today - timedelta(days=5),
        amount=95000.00,
        round_off=0.00,
        payment_mode="UPI",
        notes="MEP first fix labour release",
    )
    db.add_all([vt_lakshmi, vt_apex, vt_ramesh, vt_karthik])
    db.flush()

    db.add_all(
        [
            WorkReport(
                project_id=p1.id,
                report_date=today - timedelta(days=3),
                work_done="Completed 2nd floor beam reinforcement and electrical sleeve checks.",
                issues="Delay in 20mm aggregate tipper due to rain; rescheduled to morning.",
                next_plan="Pour 2nd floor slab concrete with 22 RMC transit mixers.",
            ),
            WorkReport(
                project_id=p2.id,
                report_date=today - timedelta(days=2),
                work_done="AAC block masonry completed for Villa 1 & Villa 2 ground floors.",
                issues=None,
                next_plan="Start plumbing pressure line chasing and lintel shuttering.",
            ),
        ]
    )

    # 7. Project Expenses, Site Petty Cash & Office Cash/Bank Vouchers
    db.add_all(
        [
            ExpenseLog(
                project_id=p1.id,
                category="Equipment Rental",
                amount=48500.00,
                description="Concrete vibrator, hoist & scaffolding monthly hire",
                date=today - timedelta(days=10),
            ),
            ExpenseLog(
                project_id=p1.id,
                category="Site Security & Housekeeping",
                amount=24000.00,
                description="Day/night security watchman wages",
                date=today - timedelta(days=5),
            ),
            ExpenseLog(
                project_id=p2.id,
                category="Fuel & Generator",
                amount=18500.00,
                description="DG diesel refill for dewatering & cutting machines",
                date=today - timedelta(days=8),
            ),
            ExpenseLog(
                project_id=p3.id,
                category="Statutory & Inspection Fees",
                amount=32000.00,
                description="Completion & utility connection inspection fee",
                date=today - timedelta(days=21),
            ),
        ]
    )

    db.add_all(
        [
            SiteExpense(
                item_name="De-watering Pump Diesel",
                category="Fuel & Generator",
                amount=4800.00,
                rate=96.00,
                quantity=50.0,
                description="50L diesel for site generator",
                date=today - timedelta(days=1),
                week_start=this_week,
                allocation="project",
                project_id=p1.id,
                created_by_id=admin_user_id,
            ),
            SiteExpense(
                item_name="Curing Hose & Fittings",
                category="Site Electricity & Water",
                amount=3250.00,
                rate=3250.00,
                quantity=1.0,
                description="High-pressure curing pipe replacement",
                date=today - timedelta(days=2),
                week_start=this_week,
                allocation="project",
                project_id=p2.id,
                created_by_id=admin_user_id,
            ),
            SiteExpense(
                item_name="Site Supervisor Tea & Refreshments",
                category="Site Security & Housekeeping",
                amount=1950.00,
                description="Weekly site inspection hospitality",
                date=today - timedelta(days=6),
                week_start=last_week,
                closed_at=now_utc - timedelta(days=2),
                allocation="other",
                project_id=None,
                created_by_id=admin_user_id,
            ),
            SiteExpense(
                item_name="Temporary Site EB Recharge",
                category="Site Electricity & Water",
                amount=6400.00,
                description="Three-phase temporary meter top-up",
                date=today - timedelta(days=8),
                week_start=last_week,
                closed_at=now_utc - timedelta(days=2),
                allocation="project",
                project_id=p1.id,
                created_by_id=admin_user_id,
            ),
        ]
    )
    db.add_all(
        [
            SiteSettlement(
                amount=15000.00,
                date=today - timedelta(days=7),
                payment_mode="Cash",
                notes="Weekly site petty cash float issued",
                created_by_id=admin_user_id,
            ),
            SiteSettlement(
                amount=10000.00,
                date=today - timedelta(days=1),
                payment_mode="UPI",
                notes="Top-up float for current week site expenses",
                created_by_id=admin_user_id,
            ),
        ]
    )

    db.add_all(
        [
            OfficeExpense(
                item_name="Head Office Monthly Rent",
                category="Office Rent & Utilities",
                amount=45000.00,
                description="T. Nagar corporate office lease",
                date=today - timedelta(days=9),
                week_start=last_week,
                closed_at=now_utc - timedelta(days=2),
                created_by_id=admin_user_id,
            ),
            OfficeExpense(
                item_name="Fiber Internet & Cloud Subscriptions",
                category="IT & Software",
                amount=5800.00,
                description="Office broadband & cloud backup tools",
                date=today - timedelta(days=3),
                week_start=this_week,
                created_by_id=admin_user_id,
            ),
            OfficeExpense(
                item_name="Plotter Blueprint Printing & Stationery",
                category="Printing & Stationery",
                amount=3450.00,
                description="A1 structural drawing sets for site engineers",
                date=today - timedelta(days=1),
                week_start=this_week,
                created_by_id=admin_user_id,
            ),
        ]
    )
    db.add_all(
        [
            OfficeSettlement(
                amount=50000.00,
                date=today - timedelta(days=8),
                payment_mode="Bank Transfer",
                notes="Office imprest & rent settlement",
                created_by_id=admin_user_id,
            ),
            OfficeSettlement(
                amount=12000.00,
                date=today - timedelta(days=2),
                payment_mode="UPI",
                notes="Weekly office petty cash replenishment",
                created_by_id=admin_user_id,
            ),
        ]
    )

    # 8. Milestones, Sticky Notes & Audit Logs
    db.add_all(
        [
            ProjectMilestone(
                project_id=p1.id,
                title="Plinth Beam & Ground Slab Completed",
                milestone_date=today - timedelta(days=45),
                details="Structural engineer inspected and cleared Stage 1 concrete cube tests.",
                status="completed",
                completed_at=now_utc - timedelta(days=45),
            ),
            ProjectMilestone(
                project_id=p1.id,
                title="Second Floor Roof Slab Casting",
                milestone_date=today + timedelta(days=4),
                details="RMC pour scheduled with 22 mixers; electrical conduiting sign-off required.",
                status="pending",
            ),
            ProjectMilestone(
                project_id=p1.id,
                title="Brickwork & Internal Plastering Completion",
                milestone_date=today + timedelta(days=35),
                details="All 4 floors AAC masonry and electrical chasing.",
                status="pending",
            ),
            ProjectMilestone(
                project_id=p2.id,
                title="Villa 1 & 2 Ground Floor Lintel & Masonry",
                milestone_date=today - timedelta(days=3),
                details="Completed inspection with client architect.",
                status="completed",
                completed_at=now_utc - timedelta(days=3),
            ),
            ProjectMilestone(
                project_id=p2.id,
                title="First Floor Slab & Waterproofing Check",
                milestone_date=today + timedelta(days=14),
                details="Schedule structural audit 48h prior to pour.",
                status="pending",
            ),
            ProjectMilestone(
                project_id=p3.id,
                title="Final Client Handover & Keys",
                milestone_date=today - timedelta(days=15),
                details="Completion certificate and final ledger settled.",
                status="completed",
                completed_at=now_utc - timedelta(days=15),
            ),
        ]
    )

    note_users = db.query(User).filter(User.is_active == True).all()  # noqa: E712
    for u in note_users:
        if u.role in ("owner", "administrator", "client_manager", "project_manager"):
            db.add_all(
                [
                    Note(
                        id=f"demo-note-{u.id}-1-{uuid4().hex[:6]}",
                        user_id=u.id,
                        sort_order=0,
                        x=24,
                        y=24,
                        topic="Follow up overdue Slab 2 payment",
                        important_info="Anand Krishnan — ₹16,45,000 balance",
                        reminder_when=now_utc + timedelta(days=1),
                        details="Share updated INV-2026-0002 statement and confirm NEFT clearance by Friday.",
                        reminder_label="Tomorrow 10:30 AM",
                        color="amber",
                        priority="high",
                        attachments=[],
                    ),
                    Note(
                        id=f"demo-note-{u.id}-2-{uuid4().hex[:6]}",
                        user_id=u.id,
                        sort_order=1,
                        x=320,
                        y=24,
                        topic="Kaveri Heights Slab 2 Concrete Pour",
                        important_info="22 RMC mixers + cube test checklist",
                        reminder_when=now_utc + timedelta(days=4),
                        details="Verify TMT steel binding & electrical conduit clearance with Ramesh Masonry Contractors.",
                        reminder_label="In 4 days",
                        color="emerald",
                        priority="medium",
                        attachments=[],
                    ),
                    Note(
                        id=f"demo-note-{u.id}-3-{uuid4().hex[:6]}",
                        user_id=u.id,
                        sort_order=2,
                        x=616,
                        y=24,
                        topic="Close Weekly Office & Site Registers",
                        important_info="Reconcile UPI & cash vouchers",
                        reminder_when=now_utc + timedelta(days=2),
                        details="Verify all site diesel bills and office stationery receipts before closing the week.",
                        reminder_label="This weekend",
                        color="sky",
                        priority="low",
                        attachments=[],
                    ),
                ]
            )

    if admin_user:
        db.add_all(
            [
                AuditLog(
                    user_id=admin_user.id,
                    actor_name=admin_user.name,
                    actor_email=admin_user.email,
                    action="create",
                    table_name="projects",
                    record_id=p1.id,
                    details=f"Created cost center {p1.project_name} ({c1.name})",
                ),
                AuditLog(
                    user_id=admin_user.id,
                    actor_name=admin_user.name,
                    actor_email=admin_user.email,
                    action="create",
                    table_name="bills",
                    record_id=b1.id,
                    details=f"Issued GST invoice {b1.bill_number} for {sh2.name}",
                ),
                AuditLog(
                    user_id=admin_user.id,
                    actor_name=admin_user.name,
                    actor_email=admin_user.email,
                    action="create",
                    table_name="vendor_transactions",
                    record_id=vt_apex.id,
                    details=f"Recorded ₹8,00,000 settlement to {vendor_apex.name}",
                ),
            ]
        )

    db.add(
        SystemSetting(
            key=DEMO_SEED_SETTING_KEY,
            value={"seeded": True, "seeded_at": now_utc.isoformat()},
        )
    )
    db.commit()
    logger.info("Demo sample data seeded across all modules.")
    return True


def seed_demo_data_on_startup(session_factory) -> None:
    try:
        with session_factory() as db:
            seed_demo_data_if_empty(db)
    except Exception as exc:
        logger.warning("Skipping automatic demo seed on startup: %s", exc)
