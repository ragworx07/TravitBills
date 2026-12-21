"""Letter Pad: letters written on the company letterhead, numbered and kept for reprinting."""

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from src.api.rest.dependencies import get_current_user, require_any_permission
from src.core.services.audit_service import log_action
from src.data.clients.session import get_db
from src.data.models.postgres.letter import Letter
from src.data.models.postgres.system_setting import SystemSetting
from src.data.models.postgres.user import User
from src.schemas.letter import LetterInput, LetterResponse, NextLetterNumberResponse

router = APIRouter()

READ_PERMISSIONS = ("tab_billing", "tab_all_bills", "bill_create", "bill_print")
WRITE_PERMISSIONS = ("tab_billing", "bill_create")


def _prefix(db: Session) -> str:
    setting = db.query(SystemSetting).filter(SystemSetting.key == "general_settings").first()
    cfg = setting.value if setting and isinstance(setting.value, dict) else {}
    return str(cfg.get("letter_prefix") or "LTR").strip().upper()


def _number_exists(db: Session, number: str, exclude_id: int | None = None) -> bool:
    query = db.query(Letter.id).filter(Letter.letter_number == number)
    if exclude_id is not None:
        query = query.filter(Letter.id != exclude_id)
    return query.first() is not None


def _next_number(db: Session) -> str:
    prefix = _prefix(db)
    year = datetime.now().year
    count = int(db.query(func.count(Letter.id)).scalar() or 0) + 1
    while True:
        candidate = f"{prefix}-{year}-{count:04d}"
        if not _number_exists(db, candidate):
            return candidate
        count += 1


def _clean(payload: LetterInput) -> dict:
    """Trims text and stores empty optional fields as NULL."""
    values = payload.model_dump(exclude={"letter_number"})
    for key, value in values.items():
        if isinstance(value, str):
            value = value.strip() if key != "body" else value.rstrip()
            values[key] = value if (value or key == "body") else None
    if not (values.get("body") or "").strip() and not values.get("subject"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Write a subject or the letter body first")
    return values


def _get(db: Session, letter_id: int) -> Letter:
    letter = db.query(Letter).filter(Letter.id == letter_id, Letter.deleted_at == None).first()  # noqa: E711
    if not letter:
        raise HTTPException(status_code=404, detail="Letter not found")
    return letter


@router.get("", response_model=list[LetterResponse])
async def list_letters(
    search: str | None = None,
    client_id: int | None = None,
    limit: int = 200,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission(*READ_PERMISSIONS)),
):
    query = db.query(Letter).filter(Letter.deleted_at == None)  # noqa: E711
    if client_id is not None:
        query = query.filter(Letter.client_id == client_id)
    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                Letter.letter_number.ilike(term),
                Letter.subject.ilike(term),
                Letter.recipient_name.ilike(term),
                Letter.recipient_company.ilike(term),
            )
        )
    return query.order_by(Letter.letter_date.desc(), Letter.id.desc()).limit(min(max(limit, 1), 500)).all()


@router.get("/next-number", response_model=NextLetterNumberResponse)
async def next_letter_number(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    return NextLetterNumberResponse(letter_number=_next_number(db))


@router.get("/{letter_id}", response_model=LetterResponse)
async def get_letter(
    letter_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_any_permission(*READ_PERMISSIONS)),
):
    return _get(db, letter_id)


@router.post("", response_model=LetterResponse, status_code=status.HTTP_201_CREATED)
async def create_letter(
    payload: LetterInput,
    db: Session = Depends(get_db),
    user: User = Depends(require_any_permission(*WRITE_PERMISSIONS)),
):
    number = (payload.letter_number or "").strip() or _next_number(db)
    if _number_exists(db, number):
        raise HTTPException(status_code=400, detail="This reference number is already in use")
    letter = Letter(**_clean(payload), letter_number=number, created_by_id=user.id)
    db.add(letter)
    db.commit()
    db.refresh(letter)
    log_action(db, user, "create", "letters", letter.id, details=f"Wrote letter {letter.letter_number}: {letter.subject or ''}")
    return letter


@router.put("/{letter_id}", response_model=LetterResponse)
async def update_letter(
    letter_id: int,
    payload: LetterInput,
    db: Session = Depends(get_db),
    user: User = Depends(require_any_permission(*WRITE_PERMISSIONS)),
):
    letter = _get(db, letter_id)
    number = (payload.letter_number or "").strip() or letter.letter_number
    if _number_exists(db, number, exclude_id=letter.id):
        raise HTTPException(status_code=400, detail="This reference number is already in use")
    for field, value in _clean(payload).items():
        setattr(letter, field, value)
    letter.letter_number = number
    db.add(letter)
    db.commit()
    db.refresh(letter)
    log_action(db, user, "update", "letters", letter.id, details=f"Edited letter {letter.letter_number}")
    return letter


@router.delete("/{letter_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_letter(
    letter_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_any_permission(*WRITE_PERMISSIONS)),
):
    letter = _get(db, letter_id)
    letter.deleted_at = datetime.utcnow()
    db.add(letter)
    db.commit()
    log_action(db, user, "delete", "letters", letter.id, details=f"Deleted letter {letter.letter_number}")
