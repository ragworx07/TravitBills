"""Checks for the bank accounts printed on invoices."""

import re

from src.core.exceptions.exceptions import AppException

# Name, account number, IFSC, branch and account type of each account.
BANK_ACCOUNTS = {
    "Bank account": ("bank_name", "bank_account_no", "bank_ifsc", "bank_branch", "bank_account_type"),
    "Second bank account": ("bank2_name", "bank2_account_no", "bank2_ifsc", "bank2_branch", "bank2_account_type"),
}

_ACCOUNT_NO = re.compile(r"[0-9]{6,20}")
_IFSC = re.compile(r"[A-Z]{4}0[A-Z0-9]{6}")


def clean_bank_account(data: dict, stored: dict, label: str, fields: tuple[str, ...]) -> None:
    """Tidy one account in place and refuse a number or IFSC that cannot be right.

    Only changed values are checked, so one saved earlier never blocks other edits.
    """
    _, number, ifsc, _, _ = fields
    if data[number] != stored.get(number):
        data[number] = re.sub(r"[\s-]", "", data[number] or "")
        if data[number] and not _ACCOUNT_NO.fullmatch(data[number]):
            raise AppException(status_code=400, detail=f"{label}: the account number must be 6 to 20 digits.")
    if data[ifsc] != stored.get(ifsc):
        data[ifsc] = re.sub(r"\s", "", data[ifsc] or "").upper()
        if data[ifsc] and not _IFSC.fullmatch(data[ifsc]):
            raise AppException(
                status_code=400,
                detail=f"{label}: the IFSC must be 11 characters: four letters, a zero, then six more.",
            )
