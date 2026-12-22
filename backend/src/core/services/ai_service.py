import asyncio
import json
import logging
import re
from typing import Any
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
from pydantic import ValidationError

from src.config import config
from src.core.services.app_knowledge import match_knowledge_by_question, render_knowledge_prompt
from src.core.services.schema_catalog import METRIC_GUIDE, schema_prompt
from src.prompts.system_prompt import CHAT_INTENT_SYSTEM_PROMPT, SQL_ANALYST_SYSTEM_PROMPT
from src.schemas.chat import ChatIntentExtraction, ChatMessage, SQLPlan

logger = logging.getLogger(__name__)


class AIService:
    """Groq-backed intent extractor and response formatter for Construction ERP.

    The prompt and request only contain the user's question, conversational history,
    and structured JSON contracts. Database credentials and arbitrary SQL are never sent.
    """

    def __init__(self) -> None:
        self.api_key = config.GROQ_API_KEY
        self.model = config.GROQ_MODEL
        self.base_url = config.GROQ_BASE_URL.rstrip("/")
        self.timeout = config.GROQ_TIMEOUT_SECONDS

    @property
    def is_configured(self) -> bool:
        return bool(self.api_key)

    async def _chat_completion(self, payload: dict[str, Any], purpose: str, attempts: int = 3) -> str | None:
        """POST to Groq, retrying transient failures and honouring rate-limit backoff."""
        last_error: Exception | None = None
        for attempt in range(attempts):
            try:
                async with httpx.AsyncClient(timeout=self.timeout) as client:
                    response = await client.post(
                        f"{self.base_url}/chat/completions",
                        headers={
                            "Authorization": f"Bearer {self.api_key}",
                            "Content-Type": "application/json",
                        },
                        json=payload,
                    )
                if response.status_code == 429:
                    wait = self._retry_after_seconds(response.headers.get("retry-after"), attempt)
                    logger.warning("Groq rate limited %s; retrying in %.1fs", purpose, wait)
                    last_error = httpx.HTTPStatusError("429", request=response.request, response=response)
                    await asyncio.sleep(wait)
                    continue
                if response.status_code >= 400:
                    logger.warning(
                        "Groq %s returned %s: %s", purpose, response.status_code, response.text[:300]
                    )
                response.raise_for_status()
                return response.json()["choices"][0]["message"]["content"]
            except (httpx.HTTPError, KeyError, IndexError, json.JSONDecodeError) as exc:
                last_error = exc
                logger.warning("Groq %s failed on attempt %s: %s", purpose, attempt + 1, exc)
                await asyncio.sleep(0.4 * (attempt + 1))

        logger.error("Groq %s failed after %s attempts: %s", purpose, attempts, last_error)
        return None

    @staticmethod
    def _retry_after_seconds(header_value: str | None, attempt: int) -> float:
        try:
            if header_value:
                return min(float(header_value), 2.5)
        except ValueError:
            pass
        return min(1.0 * (2**attempt), 2.5)

    async def generate_sql_plan(
        self,
        question: str,
        history: list[ChatMessage] | None = None,
        context: dict[str, Any] | None = None,
        previous_attempt: dict[str, str] | None = None,
    ) -> SQLPlan | None:
        """Ask the model for one read-only SQL query, a chart spec, or a follow-up question.

        Returns None when Groq is unavailable so the caller can fall back to the
        deterministic intent handlers.
        """
        if not self.api_key:
            return None

        system_prompt = "\n\n".join(
            [
                SQL_ANALYST_SYSTEM_PROMPT.strip(),
                "Product Knowledge Pack (pages, settings, themes, workflows, exact nav keys):\n"
                + render_knowledge_prompt(),
                "Database schema (PostgreSQL):\n" + schema_prompt(),
                METRIC_GUIDE,
            ]
        )

        messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
        messages.extend(
            self._history_messages(
                history,
                keep=20,
                max_chars=700,
                recent_keep=6,
                recent_max_chars=1200,
                total_max_chars=12000,
            )
        )

        request_payload: dict[str, Any] = {
            "question": question.strip(),
            "context": {**self._today_context(), **(context or {})},
        }
        if previous_attempt:
            request_payload["previous_attempt"] = previous_attempt
            request_payload["instruction"] = (
                "Your previous SQL failed. Read the error, fix the query, and return corrected JSON. "
                "If the question cannot be answered from the schema, use action 'clarify' or 'answer'."
            )
        messages.append({"role": "user", "content": json.dumps(request_payload, default=str)})

        payload: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "temperature": 0,
            # Reasoning models spend completion tokens on thinking; give enough headroom
            # without exhausting free-tier TPM quotas on back-to-back chat questions.
            "max_completion_tokens": 2048,
            "response_format": {"type": "json_object"},
        }

        content = await self._chat_completion(payload, purpose="SQL plan generation", attempts=2)
        if content is None:
            return None
        try:
            return SQLPlan.model_validate(json.loads(content))
        except (json.JSONDecodeError, ValidationError) as exc:
            logger.warning("SQL plan JSON was invalid: %s", exc)
            return None

    def _history_messages(
        self,
        history: list[ChatMessage] | None,
        keep: int,
        max_chars: int,
        *,
        recent_keep: int = 0,
        recent_max_chars: int | None = None,
        total_max_chars: int | None = None,
    ) -> list[dict[str, str]]:
        if not history:
            return []
        selected = [item for item in history[-keep:] if item.role in ("user", "assistant")]
        if not selected:
            return []

        messages: list[dict[str, str]] = []
        recent_start = max(len(selected) - recent_keep, 0) if recent_keep > 0 else len(selected)
        for index, item in enumerate(selected):
            content = item.content.strip()
            if not content:
                continue
            limit = recent_max_chars if (recent_max_chars and index >= recent_start) else max_chars
            if len(content) > limit:
                content = content[:limit] + "..."
            messages.append({"role": item.role, "content": content})

        if total_max_chars is not None:
            used = 0
            trimmed: list[dict[str, str]] = []
            for msg in reversed(messages):
                length = len(msg["content"])
                if trimmed and used + length > total_max_chars:
                    break
                trimmed.append(msg)
                used += length
            messages = list(reversed(trimmed))

        return messages

    async def extract_intent(
        self,
        question: str,
        history: list[ChatMessage] | None = None,
    ) -> ChatIntentExtraction:
        cleaned_question = question.strip()
        if not self.api_key:
            logger.info("GROQ_API_KEY is not configured; using deterministic AI Search fallback extractor.")
            return self._fallback_extract(cleaned_question)

        today_context = self._today_context()

        messages: list[dict[str, str]] = [
            {"role": "system", "content": CHAT_INTENT_SYSTEM_PROMPT},
        ]
        messages.extend(self._history_messages(history, keep=4, max_chars=400))

        messages.append({
            "role": "user",
            "content": json.dumps(
                {
                    "question": cleaned_question,
                    "context": today_context,
                }
            ),
        })

        payload = {
            "model": self.model,
            "messages": messages,
            "temperature": 0,
            "response_format": {"type": "json_object"},
        }

        content = await self._chat_completion(payload, purpose="intent extraction", attempts=2)
        if content is None:
            return self._fallback_extract(cleaned_question)
        try:
            return self._validate_json_content(content)
        except (json.JSONDecodeError, ValidationError) as exc:
            logger.warning("Intent JSON was invalid: %s", exc)
            return self._fallback_extract(cleaned_question)

    def _validate_json_content(self, content: str) -> ChatIntentExtraction:
        parsed: dict[str, Any] = json.loads(content)
        return ChatIntentExtraction.model_validate(parsed)

    def _today_context(self) -> dict[str, Any]:
        timezone = "Asia/Kolkata"
        now = datetime.now(ZoneInfo(timezone))
        return {
            "today": now.date().isoformat(),
            "timezone": timezone,
            "now_iso": now.isoformat(),
        }

    def _fallback_extract(self, question: str) -> ChatIntentExtraction:
        lowered = question.lower()
        output_type = "chart" if any(word in lowered for word in ["chart", "graph", "trend"]) else "table"
        group_by = "auto"
        if any(word in lowered for word in ["monthwise", "monthly"]):
            group_by = "month"
            if output_type == "table":
                output_type = "chart"
        date_range = "all_time"
        if "today" in lowered:
            date_range = "today"
        elif "this week" in lowered:
            date_range = "this_week"
        elif "this month" in lowered:
            date_range = "this_month"
        elif "last month" in lowered:
            date_range = "last_month"
        elif "this year" in lowered or "yearly" in lowered:
            date_range = "this_year"

        nav_phrases = (
            "where should i", "where do i", "how to enter", "how do i add",
            "how to log", "navigate to", "open ", "where is", "where are",
            "where can i", "how do i", "how to ", "change theme", "colour theme",
            "color theme", "dark mode", "light mode", "accent colour", "accent color",
            "change font", "page zoom", "show me how", "take me to", "guide me",
            "how to record", "where to enter", "how to create", "how to change",
        )
        if any(phrase in lowered for phrase in nav_phrases):
            target = match_knowledge_by_question(lowered) or "general_settings"
            return ChatIntentExtraction(
                intent="navigation_guidance",
                target_action=target,
                output_type="text",
            )

        intent = "help"
        if any(word in lowered for word in ["low stock", "out of stock", "reorder"]):
            intent = "low_stock_alerts"
        elif any(word in lowered for word in ["stock", "inventory", "product", "sku"]):
            intent = "inventory_stock"
        elif any(word in lowered for word in ["purchase", "bought"]):
            intent = "purchase_report"
        elif any(word in lowered for word in ["supplier", "vendor", "payable"]):
            intent = "supplier_summary"
        elif any(word in lowered for word in ["gst", "cgst", "sgst", "igst", "tax"]):
            intent = "gst_summary"
        elif any(word in lowered for word in ["profit", "loss", "p&l", "cogs", "margin"]):
            intent = "profit_loss"
        elif any(word in lowered for word in ["expense", "rent", "electricity", "overhead"]):
            intent = "business_expenses"
        elif any(word in lowered for word in ["pending", "due", "outstanding", "receivable", "unpaid"]):
            intent = "pending_payments"
        elif any(word in lowered for word in ["customer", "client", "buyer"]):
            intent = "customer_details"
        elif any(word in lowered for word in ["invoice", "bill", "receipt"]):
            intent = "invoice_reports"
        elif any(word in lowered for word in ["sale", "revenue", "turnover", "dashboard", "summary"]):
            intent = "sales_summary"

        return ChatIntentExtraction(
            intent=intent,
            customer_name=self._extract_after_keyword(question, ["customer", "client", "for"]),
            product_name=self._extract_after_keyword(question, ["product", "item", "sku"]),
            supplier_name=self._extract_after_keyword(question, ["supplier", "vendor", "from"]),
            expense_category=self._extract_after_keyword(question, ["expense", "category"]),
            group_by=group_by,
            date_range=date_range,
            output_type=output_type,
            limit=50,
        )

    def _extract_after_keyword(self, question: str, keywords: list[str]) -> str | None:
        for keyword in keywords:
            match = re.search(rf"\b{re.escape(keyword)}\s+([A-Za-z0-9][A-Za-z0-9 ._-]{{1,60}})", question, re.I)
            if match:
                value = re.split(r"\b(this|last|today|month|week|year|with|where|show|give)\b", match.group(1), flags=re.I)[0]
                return value.strip(" ._-") or None
        return None
