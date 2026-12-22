"""Slows down password guessing. Counts live in memory, which suits the single API process."""

from __future__ import annotations

import logging
import math
import time
from collections import deque
from threading import Lock

from fastapi import HTTPException, Request, status

logger = logging.getLogger(__name__)

WINDOW_SECONDS = 15 * 60
MAX_FAILURES_PER_CLIENT = 8
# Backstop for guesses spread over many addresses. Higher, so one bad client cannot easily
# lock the real user out.
MAX_FAILURES_PER_EMAIL = 40
MAX_TRACKED_KEYS = 10_000


class LoginGuard:
    def __init__(self, clock=time.monotonic) -> None:
        self._clock = clock
        self._failures: dict[tuple[str, str], deque[float]] = {}
        self._lock = Lock()

    @staticmethod
    def _limits(email: str, client: str) -> tuple[tuple[tuple[str, str], int], ...]:
        email = email.strip().lower()
        return (((email, client), MAX_FAILURES_PER_CLIENT), ((email, "*"), MAX_FAILURES_PER_EMAIL))

    def _recent(self, key: tuple[str, str], now: float) -> deque[float]:
        entries = self._failures.get(key)
        if entries is None:
            return deque()
        while entries and now - entries[0] >= WINDOW_SECONDS:
            entries.popleft()
        if not entries:
            del self._failures[key]
        return entries

    def check(self, email: str, client: str) -> None:
        with self._lock:
            now = self._clock()
            for key, limit in self._limits(email, client):
                entries = self._recent(key, now)
                if len(entries) >= limit:
                    wait = math.ceil(WINDOW_SECONDS - (now - entries[-limit]))
                    logger.warning("Login temporarily blocked after repeated failures")
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail=f"Too many failed sign-ins. Try again in {math.ceil(wait / 60)} minute(s).",
                        headers={"Retry-After": str(wait)},
                    )

    def record_failure(self, email: str, client: str) -> None:
        with self._lock:
            now = self._clock()
            if len(self._failures) >= MAX_TRACKED_KEYS:
                for key in list(self._failures):
                    self._recent(key, now)
                while len(self._failures) >= MAX_TRACKED_KEYS:
                    del self._failures[next(iter(self._failures))]
            for key, _ in self._limits(email, client):
                self._failures.setdefault(key, deque(maxlen=MAX_FAILURES_PER_EMAIL)).append(now)

    def record_success(self, email: str, client: str) -> None:
        with self._lock:
            self._failures.pop((email.strip().lower(), client), None)

    def reset(self) -> None:
        with self._lock:
            self._failures.clear()


login_guard = LoginGuard()


def client_address(request: Request) -> str:
    """Best-effort caller address. The proxy header can be forged, hence the per-email limit."""
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    return forwarded[:64] or (request.client.host if request.client else "unknown")
