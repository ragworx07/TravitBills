from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from src.api.rest.dependencies import get_current_user, get_db, get_role_permissions_map, require_permission
from src.core.permissions import is_admin_role, is_disguised_admin_role, role_permission_keys
from src.core.services.audit_service import (
    CUSTOM_ROLES_RECORD_ID,
    ROLE_PERMISSIONS_RECORD_ID,
    log_action,
    summarize_custom_role_changes,
    summarize_permission_changes,
)
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.core.services.bank_details import BANK_ACCOUNTS, clean_bank_account
from src.core.services.document_images import check_document_image

router = APIRouter()

ORG_DETAILS_KEY = "organization_details"
GENERAL_SETTINGS_KEY = "general_settings"
ORG_DETAILS_RECORD_ID = 9001
GENERAL_SETTINGS_RECORD_ID = 9002

DEFAULT_ORGANIZATION_DETAILS = {
    "company_name": "SNB ENTERPRISES",
    "trade_name": "",
    "gstin": "",
    "pan": "",
    "state": "Tamil Nadu",
    "state_code": "33",
    "address_line1": "",
    "address_line2": "",
    "city": "",
    "pincode": "",
    "phone": "",
    "email": "",
    "website": "",
    "bank_name": "",
    "bank_account_no": "",
    "bank_ifsc": "",
    "bank_branch": "",
    "upi_id": "",
    "default_terms": "1. Goods once sold will not be taken back unless defective.\n2. Subject to local jurisdiction.",
    "signature_image": None,
    "logo_image": None,
    "header_image": None,
    "tagline": "",
    "registration_no": "",
    "bank_account_type": "",
    "signatory_name": "",
    "signatory_designation": "",
    "branches": "",
    "certifications": "",
}

DEFAULT_GENERAL_SETTINGS = {
    "invoice_prefix": "INV",
    "non_gst_prefix": "BILL",
    "credit_note_prefix": "CN",
    "purchase_prefix": "PB",
    "quotation_prefix": "QTN",
    "challan_prefix": "DC",
    "letter_prefix": "LTR",
    "default_bill_type": "gst_tax_invoice",
    "default_tax_rate": 18.0,
    "default_supply_type": "intra_state",
    "auto_round_off": True,
    "allow_negative_stock": False,
    "financial_year_start_month": 4,
    "currency_symbol": "₹",
}


class OrganizationDetailsPayload(BaseModel):
    company_name: str = Field(min_length=1, max_length=150)
    trade_name: str | None = ""
    gstin: str | None = ""
    pan: str | None = ""
    state: str | None = "Tamil Nadu"
    state_code: str | None = "33"
    address_line1: str | None = ""
    address_line2: str | None = ""
    city: str | None = ""
    pincode: str | None = ""
    phone: str | None = ""
    email: str | None = ""
    website: str | None = ""
    bank_name: str | None = ""
    bank_account_no: str | None = ""
    bank_ifsc: str | None = ""
    bank_branch: str | None = ""
    # Optional second account, printed under the first one.
    bank2_name: str | None = Field(default="", max_length=100)
    bank2_account_no: str | None = Field(default="", max_length=40)
    bank2_ifsc: str | None = Field(default="", max_length=20)
    bank2_branch: str | None = Field(default="", max_length=100)
    bank2_account_type: str | None = Field(default="", max_length=30)
    upi_id: str | None = ""
    default_terms: str | None = ""
    signature_image: str | None = None
    logo_image: str | None = None
    # Picture at the right of the invoice header.
    header_image: str | None = None
    tagline: str | None = Field(default="", max_length=150)
    registration_no: str | None = Field(default="", max_length=60)
    bank_account_type: str | None = Field(default="", max_length=30)
    signatory_name: str | None = Field(default="", max_length=100)
    signatory_designation: str | None = Field(default="", max_length=100)
    branches: str | None = Field(default="", max_length=200)
    certifications: str | None = Field(default="", max_length=150)


class GeneralSettingsPayload(BaseModel):
    invoice_prefix: str = Field(default="INV", min_length=1, max_length=15)
    non_gst_prefix: str = Field(default="BILL", min_length=1, max_length=15)
    credit_note_prefix: str = Field(default="CN", min_length=1, max_length=15)
    purchase_prefix: str = Field(default="PB", min_length=1, max_length=15)
    quotation_prefix: str = Field(default="QTN", min_length=1, max_length=15)
    # Short, so that DC-2026-0001 stays within the 16 characters Rule 55 allows.
    challan_prefix: str = Field(default="DC", min_length=1, max_length=6)
    letter_prefix: str = Field(default="LTR", min_length=1, max_length=15)
    default_bill_type: str = "gst_tax_invoice"
    default_tax_rate: float = Field(default=18.0, ge=0, le=100)
    default_supply_type: str = "intra_state"
    auto_round_off: bool = True
    allow_negative_stock: bool = False
    financial_year_start_month: int = Field(default=4, ge=1, le=12)
    currency_symbol: str = "₹"


class PermissionsSettingsPayload(BaseModel):
    role_permissions: dict[str, list[str]] | None = None
    custom_user_roles: list[dict] | None = None


class PermissionsSettingsResponse(BaseModel):
    role_permissions: dict[str, list[str]]
    custom_user_roles: list[dict]


@router.get("/organization", response_model=OrganizationDetailsPayload)
def get_organization_details(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    setting = db.query(SystemSetting).filter(SystemSetting.key == ORG_DETAILS_KEY).first()
    merged = dict(DEFAULT_ORGANIZATION_DETAILS)
    if setting and isinstance(setting.value, dict):
        merged.update({k: v for k, v in setting.value.items() if v is not None})
    return OrganizationDetailsPayload(**merged)


@router.put("/organization", response_model=OrganizationDetailsPayload)
def update_organization_details(
    payload: OrganizationDetailsPayload,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("org_details_edit")),
):
    data = payload.model_dump()
    setting = db.query(SystemSetting).filter(SystemSetting.key == ORG_DETAILS_KEY).first()
    stored = setting.value if setting and isinstance(setting.value, dict) else {}
    # Only new images are checked, so one saved earlier never blocks other edits.
    for field, label in (
        ("logo_image", "logo"),
        ("header_image", "header picture"),
        ("signature_image", "signature image"),
    ):
        if data[field] != stored.get(field):
            check_document_image(data[field], label)
    # An app version that does not know these must not erase them.
    if "header_image" not in payload.model_fields_set:
        data["header_image"] = stored.get("header_image")
    for field in BANK_ACCOUNTS["Second bank account"]:
        if field not in payload.model_fields_set:
            data[field] = stored.get(field) or ""
    for label, fields in BANK_ACCOUNTS.items():
        clean_bank_account(data, stored, label, fields)
    if not setting:
        setting = SystemSetting(key=ORG_DETAILS_KEY, value=data)
        db.add(setting)
    else:
        setting.value = data
    db.commit()
    log_action(
        db,
        user,
        "update",
        "organization_settings",
        ORG_DETAILS_RECORD_ID,
        details=f"Updated organization details ({payload.company_name})",
    )
    return OrganizationDetailsPayload(**data)


@router.get("/general", response_model=GeneralSettingsPayload)
def get_general_settings(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    setting = db.query(SystemSetting).filter(SystemSetting.key == GENERAL_SETTINGS_KEY).first()
    merged = dict(DEFAULT_GENERAL_SETTINGS)
    if setting and isinstance(setting.value, dict):
        merged.update({k: v for k, v in setting.value.items() if v is not None})
    return GeneralSettingsPayload(**merged)


@router.put("/general", response_model=GeneralSettingsPayload)
def update_general_settings(
    payload: GeneralSettingsPayload,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("settings_general_edit")),
):
    data = payload.model_dump()
    setting = db.query(SystemSetting).filter(SystemSetting.key == GENERAL_SETTINGS_KEY).first()
    if not setting:
        setting = SystemSetting(key=GENERAL_SETTINGS_KEY, value=data)
        db.add(setting)
    else:
        setting.value = data
    db.commit()
    log_action(
        db,
        user,
        "update",
        "general_settings",
        GENERAL_SETTINGS_RECORD_ID,
        details="Updated general billing, tax, and inventory settings",
    )
    return GeneralSettingsPayload(**data)


@router.get("/permissions", response_model=PermissionsSettingsResponse)
def get_permissions_settings(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    perms_setting = db.query(SystemSetting).filter(SystemSetting.key == "role_permissions").first()
    roles_setting = db.query(SystemSetting).filter(SystemSetting.key == "custom_user_roles").first()

    role_permissions = perms_setting.value if perms_setting and isinstance(perms_setting.value, dict) else {}
    custom_user_roles = roles_setting.value if roles_setting and isinstance(roles_setting.value, list) else []

    return PermissionsSettingsResponse(
        role_permissions=role_permissions,
        custom_user_roles=custom_user_roles,
    )


def _validate_permission_changes(db: Session, actor: User, payload: PermissionsSettingsPayload) -> None:
    names = [str(role) for role in (payload.role_permissions or {})]
    for item in payload.custom_user_roles or []:
        if isinstance(item, dict):
            names.extend(str(item[key]) for key in ("role", "customId", "id") if item.get(key))
    for name in names:
        if is_disguised_admin_role(name):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"'{name}' is too close to a built-in admin role. Choose a different role name.",
            )

    if payload.role_permissions is None or is_admin_role(actor.role):
        return
    stored = get_role_permissions_map(db)
    own = role_permission_keys(actor.role, stored)
    for role, keys in payload.role_permissions.items():
        if is_admin_role(role):
            continue  # Admin roles always have full access, whatever is stored for them.
        added = {str(key) for key in (keys or [])} - role_permission_keys(role, stored)
        if added - own:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You cannot grant access that you do not have yourself: " + ", ".join(sorted(added - own)),
            )


@router.put("/permissions", response_model=PermissionsSettingsResponse)
def update_permissions_settings(
    payload: PermissionsSettingsPayload,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("role_manage")),
):
    _validate_permission_changes(db, user, payload)
    permission_details = None
    custom_role_details = None

    if payload.role_permissions is not None:
        perms_setting = db.query(SystemSetting).filter(SystemSetting.key == "role_permissions").first()
        previous = {
            str(role): [str(key) for key in (keys or [])]
            for role, keys in (perms_setting.value.items() if perms_setting and isinstance(perms_setting.value, dict) else [])
        }
        if not perms_setting:
            perms_setting = SystemSetting(key="role_permissions", value=payload.role_permissions)
            db.add(perms_setting)
        else:
            perms_setting.value = payload.role_permissions
        permission_details = summarize_permission_changes(previous, payload.role_permissions)

    if payload.custom_user_roles is not None:
        roles_setting = db.query(SystemSetting).filter(SystemSetting.key == "custom_user_roles").first()
        previous_roles = list(roles_setting.value) if roles_setting and isinstance(roles_setting.value, list) else []
        if not roles_setting:
            roles_setting = SystemSetting(key="custom_user_roles", value=payload.custom_user_roles)
            db.add(roles_setting)
        else:
            roles_setting.value = payload.custom_user_roles
        custom_role_details = summarize_custom_role_changes(previous_roles, payload.custom_user_roles)

    db.commit()

    if permission_details:
        log_action(db, user, "update", "role_permissions", ROLE_PERMISSIONS_RECORD_ID, details=permission_details)
    if custom_role_details:
        log_action(db, user, "update", "custom_user_roles", CUSTOM_ROLES_RECORD_ID, details=custom_role_details)

    return get_permissions_settings(db=db, _=user)
