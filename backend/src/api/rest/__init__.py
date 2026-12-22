from fastapi import APIRouter

from src.api.rest.routes import (
    audit,
    auth,
    backups,
    billing,
    chat,
    chatbot,
    clients,
    delivery_challans,
    finance,
    health,
    material_master,
    notes,
    office,
    purchase_bills,
    quotations,
    letters,
    settings,
    vendor_master,
)

api_router = APIRouter()
api_router.include_router(auth.router, prefix="/auth", tags=["auth"])
api_router.include_router(audit.router, prefix="/audit", tags=["audit"])
api_router.include_router(settings.router, prefix="/settings", tags=["settings"])

# Section 1: Billing
api_router.include_router(billing.router, prefix="/billing", tags=["billing"])
api_router.include_router(quotations.router, prefix="/quotations", tags=["quotations"])
api_router.include_router(delivery_challans.router, prefix="/delivery-challans", tags=["delivery-challans"])
api_router.include_router(letters.router, prefix="/letters", tags=["letters"])
api_router.include_router(clients.router, prefix="/clients", tags=["customers"])

# Section 2: Inventory Management
api_router.include_router(material_master.router, prefix="/products", tags=["products"])
api_router.include_router(material_master.router, prefix="/material-master", tags=["products-legacy-alias"])
api_router.include_router(vendor_master.router, prefix="/suppliers", tags=["suppliers"])
api_router.include_router(vendor_master.router, prefix="/vendor-master", tags=["suppliers-legacy-alias"])
api_router.include_router(purchase_bills.router, prefix="/purchase-bills", tags=["purchase-bills"])

# Section 3: Finance
api_router.include_router(finance.router, prefix="/finance", tags=["finance"])
api_router.include_router(office.router, prefix="/expenses", tags=["expenses"])
api_router.include_router(office.router, prefix="/office", tags=["expenses-legacy-alias"])

# Section 4: Settings & Utilities
api_router.include_router(backups.router, prefix="/backups", tags=["backups"])
api_router.include_router(notes.router, prefix="/notes", tags=["notes"])
api_router.include_router(chat.router)
api_router.include_router(chatbot.router)
api_router.include_router(health.router)
