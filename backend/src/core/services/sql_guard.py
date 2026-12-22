"""Validation, scoping, and execution of the read-only SQL the LLM writes.

The model is only ever allowed to produce a single SELECT. Before anything runs we
parse it, reject every writing or system construct and every function that is not on
the allowlist, and confirm each referenced table exists in the catalog. Row visibility is not left to the model: every scoped
table is replaced by a CTE of the same name that pre-filters soft-deleted rows and
restricts project access, so the model's query physically cannot see more than the
current user may read.
"""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Any

import sqlglot
from sqlalchemy import text
from sqlalchemy.orm import Session
from sqlglot import exp
from sqlglot.errors import SqlglotError

from src.core.services.schema_catalog import HIDDEN_COLUMNS, allowed_table_names, schema_tables
from src.data.clients.base_class import metadata

MAX_ROWS = 500
STATEMENT_TIMEOUT_MS = 8000

# Sensitive admin/internal tables restricted unless caller has explicit RBAC rights.
RESTRICTED_TABLES = frozenset(
    {
        "users",
        "audit_logs",
    }
)

_FORBIDDEN_KEYWORDS = (
    "insert",
    "update",
    "delete",
    "drop",
    "alter",
    "create",
    "truncate",
    "grant",
    "revoke",
    "comment",
    "copy",
    "vacuum",
    "reindex",
    "cluster",
    "listen",
    "notify",
    "call",
    "do",
    "execute",
    "prepare",
    "deallocate",
    "discard",
    "lock",
    "merge",
    "refresh",
    "set",
    "reset",
    "begin",
    "commit",
    "rollback",
    "savepoint",
    "into",
    "returning",
    "nextval",
    "setval",
    "currval",
    "dblink",
    "lo_import",
    "lo_export",
    "information_schema",
)

_FORBIDDEN_PATTERNS = (
    re.compile(r"\bpg_\w+", re.I),
    re.compile(r"\bpassword_hash\b", re.I),
    re.compile(r"\$\$"),
    re.compile(r"\bcurrent_setting\b", re.I),
    re.compile(r"\bset_config\b", re.I),
    re.compile(r"\w+\s*\.\s*\w+\s*\.", re.I),  # schema.table.column style qualification
)

_STRING_LITERAL_RE = re.compile(r"'(?:''|[^'])*'")

# sqlglot gives well-known functions their own node types; anything else arrives as "Anonymous".
# Only these extra names may run. PostgreSQL ships functions such as query_to_xml() that execute
# SQL held in a string, which no table check could see.
_ALLOWED_EXTRA_FUNCTIONS = frozenset(
    {
        "age",
        "btrim",
        "cardinality",
        "char_length",
        "character_length",
        "clock_timestamp",
        "cume_dist",
        "date_part",
        "date_trunc",
        "dense_rank",
        "div",
        "format",
        "initcap",
        "isfinite",
        "justify_days",
        "justify_hours",
        "justify_interval",
        "lpad",
        "ltrim",
        "make_date",
        "make_interval",
        "mod",
        "mode",
        "nullif",
        "num_nonnulls",
        "num_nulls",
        "octet_length",
        "percent_rank",
        "regexp_match",
        "regexp_replace",
        "repeat",
        "reverse",
        "rpad",
        "rtrim",
        "split_part",
        "statement_timestamp",
        "string_agg",
        "strpos",
        "substr",
        "timezone",
        "to_char",
        "to_date",
        "to_number",
        "to_timestamp",
        "translate",
        "trunc",
        "width_bucket",
    }
)
_FORBIDDEN_NODES = (exp.DML, exp.DDL, exp.Command, exp.Into, exp.Lock, exp.XMLTable)


class SQLValidationError(ValueError):
    """The generated SQL is unsafe or references something that does not exist."""


def _parse(sql: str) -> exp.Query:
    try:
        statements = sqlglot.parse(sql, read="postgres")
    except (SqlglotError, RecursionError) as exc:
        raise SQLValidationError("The query could not be understood. Use simple PostgreSQL SELECT syntax.") from exc
    statements = [statement for statement in statements if statement is not None]
    if not statements:
        raise SQLValidationError("No SQL was produced.")
    if len(statements) > 1:
        raise SQLValidationError("Only a single SQL statement is allowed.")
    if not isinstance(statements[0], exp.Query):
        raise SQLValidationError("Only SELECT queries are allowed.")
    return statements[0]


def _render(tree: exp.Query) -> str:
    return tree.sql(dialect="postgres", comments=False)


def _identifier_name(identifier: exp.Identifier) -> str:
    """PostgreSQL folds unquoted names to lower case and keeps quoted ones as written."""
    return identifier.name if identifier.args.get("quoted") else identifier.name.lower()


def _cte_names(tree: exp.Query) -> set[str]:
    return {_identifier_name(cte.args["alias"].this) for cte in tree.find_all(exp.CTE)}


def _table_names(tree: exp.Query) -> set[str]:
    names: set[str] = set()
    for table in tree.find_all(exp.Table):
        if not isinstance(table.this, exp.Identifier):
            raise SQLValidationError("Only tables from the provided schema may be used in FROM.")
        name = _identifier_name(table.this)
        if table.args.get("catalog"):
            raise SQLValidationError("Do not qualify table names.")
        schema = table.args.get("db")
        if schema is not None and _identifier_name(schema) != "public":
            name = f"{_identifier_name(schema)}.{name}"
        names.add(name)
    return names


def _check_functions(tree: exp.Query) -> None:
    for function in tree.find_all(exp.Anonymous):
        name = function.name.lower()
        if name not in _ALLOWED_EXTRA_FUNCTIONS:
            raise SQLValidationError(f"The function '{name}' is not allowed.")


def validate_select(
    sql: str,
    *,
    restricted: bool = False,
    blocked_tables: set[str] | frozenset[str] | None = None,
) -> str:
    if not sql or not sql.strip():
        raise SQLValidationError("No SQL was produced.")

    # Everything below, including execution, uses SQL rebuilt from the parsed query. What was
    # checked is therefore exactly what PostgreSQL receives.
    tree = _parse(sql)
    for node in tree.find_all(*_FORBIDDEN_NODES):
        raise SQLValidationError(f"'{node.key}' is not allowed in a read-only query.")
    _check_functions(tree)

    known = allowed_table_names()
    local_names = _cte_names(tree)
    used = _table_names(tree)
    unknown = sorted(name for name in used if name not in known and name not in local_names)
    if unknown:
        raise SQLValidationError(
            f"Unknown table(s): {', '.join(unknown)}. Only tables from the provided schema may be queried."
        )
    collisions = sorted(local_names.intersection(set(metadata.tables) | known))
    if collisions:
        raise SQLValidationError(
            f"Do not define a CTE named after a table ({', '.join(collisions)}). Pick a different CTE name."
        )

    # An unqualified name resolves to the filtered copy that build_scoped_sql puts in front.
    for table in tree.find_all(exp.Table):
        table.set("db", None)
    cleaned = _render(tree)
    scrubbed = _STRING_LITERAL_RE.sub("''", cleaned)

    for keyword in _FORBIDDEN_KEYWORDS:
        if re.search(rf"\b{re.escape(keyword)}\b", scrubbed, re.I):
            raise SQLValidationError(f"The keyword '{keyword}' is not allowed in a read-only query.")
    for pattern in _FORBIDDEN_PATTERNS:
        if pattern.search(scrubbed):
            raise SQLValidationError("The query uses a construct that is not allowed in a read-only query.")

    scoped = used.intersection(known)
    if "users" in scoped and re.search(r"(?:\bselect|\.)\s*\*", scrubbed, re.I):
        raise SQLValidationError("Wildcard SELECT * is not allowed when querying users.")

    effective_blocked = set(blocked_tables or set())
    if restricted:
        effective_blocked.update(RESTRICTED_TABLES)
    if effective_blocked:
        blocked = sorted(scoped.intersection(effective_blocked))
        if blocked:
            raise SQLValidationError(
                f"Your role does not have permission to query: {', '.join(blocked)}."
            )

    return cleaned


def build_scoped_sql(
    sql: str,
    *,
    accessible_project_ids: list[int] | None = None,
    full_access: bool = True,
    max_rows: int = MAX_ROWS,
) -> str:
    """Wrap validated SQL so it can only read rows the current user may see."""
    catalog = schema_tables()
    guards: list[str] = []

    for name in sorted(_table_names(_parse(sql)).intersection(catalog)):
        info = catalog[name]
        conditions: list[str] = []
        if info.soft_delete_column:
            conditions.append(f"{info.soft_delete_column} IS NULL")
        if not full_access and info.project_column:
            if accessible_project_ids:
                ids = ", ".join(str(int(value)) for value in accessible_project_ids)
                conditions.append(f"{info.project_column} IN ({ids})")
            else:
                conditions.append("false")
        # Leave hidden columns out of the copy, so "SELECT u FROM users u" cannot reveal them either.
        hides_columns = any(table == name for table, _ in HIDDEN_COLUMNS)
        if conditions or hides_columns:
            visible = [c.name for c in metadata.tables[name].columns if (name, c.name) not in HIDDEN_COLUMNS]
            columns = ", ".join(f'"{column}"' for column in visible) if hides_columns else "*"
            where = f" WHERE {' AND '.join(conditions)}" if conditions else ""
            guards.append(f"{name} AS (SELECT {columns} FROM public.{name}{where})")

    limit = max(1, min(int(max_rows), MAX_ROWS))
    inner = f"SELECT * FROM (\n{sql}\n) AS ai_result LIMIT {limit}"
    if not guards:
        return inner
    return "WITH " + ",\n     ".join(guards) + "\n" + inner


def _normalize(value: Any) -> Any:
    if isinstance(value, Decimal):
        number = float(value)
        return int(number) if number.is_integer() else round(number, 2)
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, datetime):
        return value.isoformat(sep=" ", timespec="minutes")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float):
        return int(value) if value.is_integer() else round(value, 2)
    if isinstance(value, (dict, list)):
        return str(value)
    return value


def execute_select(db: Session, sql: str) -> tuple[list[str], list[list[Any]]]:
    """Run the scoped SQL in a fresh read-only transaction and return plain rows."""
    db.rollback()
    try:
        db.execute(text("SET TRANSACTION READ ONLY"))
        db.execute(text(f"SET LOCAL statement_timeout = {int(STATEMENT_TIMEOUT_MS)}"))
        result = db.execute(text(sql))
        columns = list(result.keys())
        rows = [[_normalize(value) for value in row] for row in result.fetchall()]
        return columns, rows
    finally:
        db.rollback()
