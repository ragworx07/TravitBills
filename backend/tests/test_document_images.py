import pytest

from src.core.exceptions.exceptions import AppException
from src.core.services.document_images import MAX_IMAGE_CHARS, check_document_image


@pytest.mark.parametrize("value", [None, "", "  ", "data:image/png;base64,iVBORw0KGgo=", "https://example.com/logo.png"])
def test_accepts_empty_and_raster_images(value):
    check_document_image(value, "logo")


@pytest.mark.parametrize(
    "value",
    [
        "data:image/svg+xml;base64,PHN2Zz4=",
        "data:text/html;base64,PGI+",
        "javascript:alert(1)",
        "http://example.com/logo.png",
        'data:image/png;base64,AAAA" onerror="x',
        "data:image/png;base64," + "A" * MAX_IMAGE_CHARS,
    ],
)
def test_rejects_other_content_and_oversized_images(value):
    with pytest.raises(AppException) as error:
        check_document_image(value, "logo")
    assert error.value.status_code == 400
