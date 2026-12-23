from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from fastapi import HTTPException, status

TWO_DP = Decimal("0.01")
THREE_DP = Decimal("0.001")
HUNDRED = Decimal("100")
# Rounding to the nearest rupee never needs more than this; anything larger is a hidden discount.
MAX_ROUND_OFF = Decimal("1")
# The largest amount the database columns hold.
MAX_TOTAL = Decimal("9999999999.99")


def to_decimal(value: float | int | Decimal | str | None, default: str = "0") -> Decimal:
    if value is None or value == "":
        return Decimal(default)
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


def q2(value: Decimal) -> Decimal:
    return value.quantize(TWO_DP, rounding=ROUND_HALF_UP)


def q3(value: Decimal) -> Decimal:
    return value.quantize(THREE_DP, rounding=ROUND_HALF_UP)


@dataclass
class ComputedLine:
    product_id: int | None
    description: str
    hsn_code: str
    unit: str
    quantity: Decimal
    unit_price: Decimal
    discount_percent: Decimal
    discount_amount: Decimal
    taxable_amount: Decimal
    tax_rate: Decimal
    cgst_rate: Decimal
    sgst_rate: Decimal
    igst_rate: Decimal
    cgst_amount: Decimal
    sgst_amount: Decimal
    igst_amount: Decimal


@dataclass
class ComputedDocument:
    lines: list[ComputedLine]
    subtotal: Decimal
    item_discount_total: Decimal
    invoice_discount_amount: Decimal
    total_discount_amount: Decimal
    cgst_amount: Decimal
    sgst_amount: Decimal
    igst_amount: Decimal
    tax_amount: Decimal
    round_off: Decimal
    total_amount: Decimal


def calculate_document_totals(
    *,
    raw_items: list[dict],
    is_gst: bool,
    supply_type: str,
    invoice_discount_amount: float | Decimal = 0,
    round_off: float | Decimal = 0,
    auto_round: bool = False,
) -> ComputedDocument:
    """Authoritative Decimal-safe calculation for Sales Invoices and Purchase Bills.

    Item-level discounts reduce each line's taxable value first; invoice-level
    discount is allocated proportionally across lines so GST is computed strictly
    on the net discounted taxable value without negative totals.
    """
    if not raw_items:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="At least one line item is required",
        )

    inv_disc = q2(to_decimal(invoice_discount_amount))
    if inv_disc < Decimal("0"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invoice discount cannot be negative")

    raw_sup = (supply_type or "intra_state").strip().lower().replace("-", "_")
    if raw_sup in {"interstate", "inter_state"}:
        normalized_supply = "inter_state"
    else:
        normalized_supply = "intra_state"

    pre_lines: list[dict] = []
    item_disc_total = Decimal("0")
    net_after_item_disc_total = Decimal("0")

    for raw in raw_items:
        qty = q3(to_decimal(raw.get("quantity"), "1"))
        price = q2(to_decimal(raw.get("unit_price", raw.get("rate", raw.get("purchase_price"))), "0"))
        if qty <= Decimal("0"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Item quantity must be greater than 0")
        if price < Decimal("0"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unit price cannot be negative")

        line_gross = q2(qty * price)
        disc_pct = q2(to_decimal(raw.get("discount_percent"), "0"))
        disc_amt = q2(to_decimal(raw.get("discount_amount"), "0"))
        if disc_pct < Decimal("0") or disc_pct > HUNDRED:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Item discount % must be between 0 and 100")
        if disc_amt < Decimal("0"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Item discount amount cannot be negative")

        if disc_pct > Decimal("0") and disc_amt == Decimal("0"):
            disc_amt = q2((line_gross * disc_pct) / HUNDRED)
        if disc_amt > line_gross:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Discount on '{raw.get('description', 'item')}' exceeds line subtotal",
            )

        line_after_item_disc = q2(line_gross - disc_amt)
        raw_tax_rate = q2(to_decimal(raw.get("tax_rate"), "0"))
        if raw_tax_rate == Decimal("0"):
            raw_tax_rate = q2(
                to_decimal(raw.get("igst_rate"), "0")
                if normalized_supply == "inter_state"
                else to_decimal(raw.get("cgst_rate"), "0") + to_decimal(raw.get("sgst_rate"), "0")
            )
        if raw_tax_rate < Decimal("0") or raw_tax_rate > HUNDRED:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Tax rate must be between 0 and 100")

        effective_tax_rate = raw_tax_rate if is_gst else Decimal("0")
        item_disc_total += disc_amt
        net_after_item_disc_total += line_after_item_disc
        pre_lines.append(
            {
                "product_id": raw.get("product_id"),
                "description": str(raw.get("description") or "").strip(),
                "hsn_code": str(raw.get("hsn_code") or "").strip(),
                "unit": str(raw.get("unit") or "pcs").strip() or "pcs",
                "quantity": qty,
                "unit_price": price,
                "discount_percent": disc_pct,
                "discount_amount": disc_amt,
                "line_after_item_disc": line_after_item_disc,
                "tax_rate": effective_tax_rate,
            }
        )

    if inv_disc > net_after_item_disc_total:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invoice-level discount cannot exceed subtotal after item discounts",
        )

    # Allocate invoice-level discount proportionally across lines
    allocated_disc_sum = Decimal("0")
    computed_lines: list[ComputedLine] = []
    subtotal = Decimal("0")
    cgst_total = Decimal("0")
    sgst_total = Decimal("0")
    igst_total = Decimal("0")

    for idx, entry in enumerate(pre_lines):
        base = entry["line_after_item_disc"]
        if inv_disc == Decimal("0") or net_after_item_disc_total == Decimal("0"):
            line_inv_disc = Decimal("0")
        elif idx == len(pre_lines) - 1:
            line_inv_disc = q2(inv_disc - allocated_disc_sum)
        else:
            line_inv_disc = q2((inv_disc * base) / net_after_item_disc_total)
            allocated_disc_sum += line_inv_disc

        taxable = q2(max(base - line_inv_disc, Decimal("0")))
        rate = entry["tax_rate"]

        if not is_gst or rate == Decimal("0"):
            cgst_r = sgst_r = igst_r = Decimal("0")
            cgst_a = sgst_a = igst_a = Decimal("0")
        elif normalized_supply == "inter_state":
            cgst_r = sgst_r = Decimal("0")
            igst_r = rate
            cgst_a = sgst_a = Decimal("0")
            igst_a = q2((taxable * igst_r) / HUNDRED)
        else:
            cgst_r = q2(rate / Decimal("2"))
            sgst_r = q2(rate - cgst_r)
            igst_r = Decimal("0")
            cgst_a = q2((taxable * cgst_r) / HUNDRED)
            sgst_a = q2((taxable * sgst_r) / HUNDRED)
            igst_a = Decimal("0")

        subtotal += taxable
        cgst_total += cgst_a
        sgst_total += sgst_a
        igst_total += igst_a

        computed_lines.append(
            ComputedLine(
                product_id=entry["product_id"],
                description=entry["description"],
                hsn_code=entry["hsn_code"],
                unit=entry["unit"],
                quantity=entry["quantity"],
                unit_price=entry["unit_price"],
                discount_percent=entry["discount_percent"],
                discount_amount=entry["discount_amount"],
                taxable_amount=taxable,
                tax_rate=rate,
                cgst_rate=cgst_r,
                sgst_rate=sgst_r,
                igst_rate=igst_r,
                cgst_amount=cgst_a,
                sgst_amount=sgst_a,
                igst_amount=igst_a,
            )
        )

    tax_total = q2(cgst_total + sgst_total + igst_total)
    raw_total = q2(subtotal + tax_total)

    if auto_round:
        rounded_total = raw_total.quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        final_round_off = q2(rounded_total - raw_total)
    else:
        final_round_off = q2(to_decimal(round_off))
        if abs(final_round_off) > MAX_ROUND_OFF:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Round-off must be between -₹{MAX_ROUND_OFF} and +₹{MAX_ROUND_OFF}. Use a discount instead.",
            )

    final_total = q2(raw_total + final_round_off)
    if final_total > MAX_TOTAL or any(line.quantity * line.unit_price > MAX_TOTAL for line in computed_lines):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The amounts are too large. Check the quantities and rates")
    if final_total < Decimal("0"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Final total cannot be negative")

    return ComputedDocument(
        lines=computed_lines,
        subtotal=q2(subtotal),
        item_discount_total=q2(item_disc_total),
        invoice_discount_amount=q2(inv_disc),
        total_discount_amount=q2(item_disc_total + inv_disc),
        cgst_amount=q2(cgst_total),
        sgst_amount=q2(sgst_total),
        igst_amount=q2(igst_total),
        tax_amount=tax_total,
        round_off=final_round_off,
        total_amount=final_total,
    )
