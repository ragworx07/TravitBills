from datetime import datetime, timezone

from sqlalchemy import DateTime, ForeignKey, Identity, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from src.data.clients.base_class import Base


class OrganizationGoogleDrive(Base):
    """One Google account connected by the owner for organization backups."""

    __tablename__ = "organization_google_drive"

    id: Mapped[int] = mapped_column(Identity(always=False), primary_key=True)
    google_email: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    refresh_token_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    backup_folder_id: Mapped[str | None] = mapped_column(String(128))
    connected_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    connected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
