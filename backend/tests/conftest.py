"""Keeps the tests away from real data: they write to, and clean up in, the configured database."""

import os
from urllib.parse import urlsplit

import pytest

from src.config import config
from src.core.services.login_guard import login_guard

_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def pytest_configure() -> None:
    target = urlsplit(config.DATABASE_URL)
    if target.hostname not in _LOCAL_HOSTS and os.getenv("ALLOW_REMOTE_TEST_DATABASE") != "yes":
        raise pytest.UsageError(
            f"Refusing to run the tests against the database at '{target.hostname}'. They create and delete "
            "records. Set DATABASE_URL to a throwaway local PostgreSQL database."
        )


@pytest.fixture(autouse=True)
def _fresh_login_guard():
    login_guard.reset()
    yield
    login_guard.reset()
