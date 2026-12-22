from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, BaseModel, EmailStr, Field

from src.data.models.postgres.enums import UserRole
from src.schemas.common import ORMModel
from src.utils.auth_utils import MAX_PASSWORD_BYTES


def _password_fits_bcrypt(value: str) -> str:
    if len(value.encode("utf-8")) > MAX_PASSWORD_BYTES:
        raise ValueError(f"Password must be {MAX_PASSWORD_BYTES} characters or fewer")
    return value


NewPassword = Annotated[str, Field(min_length=8), AfterValidator(_password_fits_bcrypt)]


class UserBase(BaseModel):
    name: str
    email: EmailStr
    role: str | None = None
    phone: str | None = None


class UserCreate(UserBase):
    password: NewPassword
    role: str


class PasswordResetRequest(BaseModel):
    password: NewPassword


class PublicSignupRequest(BaseModel):
    name: str
    email: EmailStr
    password: NewPassword
    phone: str | None = None


class OwnerBootstrapRequest(BaseModel):
    name: str
    email: EmailStr
    password: NewPassword
    phone: str | None = None


class RoleAssignmentRequest(BaseModel):
    role: str


class UserResponse(UserBase, ORMModel):
    id: int
    created_at: datetime
    updated_on: datetime
    is_active: bool
