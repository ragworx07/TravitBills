"""Checks for the logo and signature images stored with the organization details."""

import re

from src.core.exceptions.exceptions import AppException

# Every screen loads these with the organization details, so they have to stay small.
MAX_IMAGE_CHARS = 1_000_000
_RASTER_DATA_URI = re.compile(r"data:image/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}", re.IGNORECASE)


def check_document_image(value: str | None, label: str) -> None:
    """Accepts an empty value, an https address or a PNG/JPG/WEBP/GIF data URI, as the printed documents do."""
    image = (value or "").strip()
    if not image or image.lower().startswith("https://"):
        return
    if len(image) > MAX_IMAGE_CHARS:
        raise AppException(status_code=400, detail=f"The {label} is too large. Upload a smaller image.")
    if not _RASTER_DATA_URI.fullmatch(image):
        raise AppException(status_code=400, detail=f"The {label} must be a PNG, JPG or WEBP image.")
