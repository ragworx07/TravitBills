import pytest
from pydantic import ValidationError

from src.api.rest.routes.settings import OrganizationDetailsPayload
from src.core.exceptions.exceptions import AppException
from src.core.services.bank_details import BANK_ACCOUNTS, clean_bank_account

FIRST = BANK_ACCOUNTS["Bank account"]
SECOND = BANK_ACCOUNTS["Second bank account"]


def test_every_bank_field_is_part_of_the_organization_details():
    assert set(FIRST + SECOND) <= set(OrganizationDetailsPayload.model_fields)


def test_spaces_are_removed_and_ifsc_is_upper_case():
    data = {"bank2_account_no": " 0000 1111-2222 ", "bank2_ifsc": " test0000001 "}
    clean_bank_account(data, {}, "Second bank account", SECOND)
    assert data == {"bank2_account_no": "000011112222", "bank2_ifsc": "TEST0000001"}


@pytest.mark.parametrize("value", [None, ""])
def test_an_account_can_be_left_empty(value):
    clean_bank_account({"bank_account_no": value, "bank_ifsc": value}, {}, "Bank account", FIRST)


@pytest.mark.parametrize(
    ("number", "ifsc"),
    [("12345", ""), ("12345678O", ""), ("", "TEST1000001"), ("", "TEST000001"), ("", "TESTO000001")],
)
def test_a_wrong_number_or_ifsc_is_refused(number, ifsc):
    with pytest.raises(AppException) as error:
        clean_bank_account({"bank_account_no": number, "bank_ifsc": ifsc}, {}, "Bank account", FIRST)
    assert error.value.status_code == 400


def test_a_value_saved_earlier_does_not_block_other_edits():
    old = {"bank_account_no": "A/C 12", "bank_ifsc": "OLD"}
    data = dict(old)
    clean_bank_account(data, old, "Bank account", FIRST)
    assert data == old


def test_overlong_second_account_text_is_refused():
    with pytest.raises(ValidationError):
        OrganizationDetailsPayload(company_name="Test", bank2_name="x" * 101)
