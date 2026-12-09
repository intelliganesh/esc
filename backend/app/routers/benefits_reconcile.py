"""Benefits Reconciliation and Benefits form lookups."""

from decimal import Decimal
from pathlib import Path
from threading import Lock
from typing import Annotated
import re
import xml.etree.ElementTree as ET

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from pyodbc import Error as OdbcError
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import get_settings
from app.db import create_database_engine, engine
from app.scheduler_runtime import database_cursor, database_timeout

router = APIRouter(prefix="/benefits", tags=["benefits"])

_catalog = ET.parse(Path(__file__).resolve().parents[2] / "query.brl").getroot()
_queries = {
    node.attrib["sqlid"]: (node.text or "").strip()
    for node in _catalog.findall("sql")
    if node.attrib.get("sqlid") in {"2", "4", "9", "10", "11"}
}
# The lookup queries resolve two-part export names in Prism. A separate
# pool keeps that context out of the default application connections.
lookup_engine = create_database_engine("Prism")
_search_statement = text(re.sub(
    r"'@(EMP_ID|BEN_CLASS_ID|FLAG)'|@(CLIENT_ID|IYEAR)\b",
    lambda match: ":" + (match.group(1) or match.group(2)),
    _queries["2"],
))
_plan_types_statement = text(re.sub(
    r"'@(OPT_CHECK)'|@(OPT_YEAR|OPT_MONTH)\b",
    lambda match: ":" + (match.group(1) or match.group(2)),
    _queries["11"],
))
_carry_forward_call = (
    "EXEC [Syd].[dbo].[ben_reconcile_carry_forward] @year=?, @plan_category=?, @carry_forward=?"
)
_premium_load_call = (
    "EXEC [Syd].[dbo].[LOAD_PREMIUM_DATA_UPD] @BEN_CLASS=?, @IN_YEAR=?, @IN_MONTH=?, @IN_FLAG=?, @IN_USER=?"
)
_write_lock = Lock()
_amount = re.compile(r"[ \t]*[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)[ \t]*")


class ReconcileSearch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    clientId: str = Field(pattern=r"^[0-9]+$", max_length=19)
    employeeId: str = Field(min_length=1, max_length=255)
    year: int = Field(ge=1, le=9999)
    benefitType: str = Field(min_length=1, max_length=20)


class CarryForwardInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    year: Annotated[int, Field(strict=True, ge=1, le=9999)]
    planCategory: str = Field(min_length=1, max_length=20)
    thresholdAmount: str = Field(min_length=1, max_length=20)

    @field_validator("planCategory")
    @classmethod
    def required_category(cls, value: str) -> str:
        if not value.strip() or "\x00" in value:
            raise ValueError("Select a plan category.")
        return value

    @field_validator("thresholdAmount")
    @classmethod
    def valid_amount(cls, value: str) -> str:
        if not _amount.fullmatch(value):
            raise ValueError("Enter a decimal threshold amount.")
        return value


class PremiumLoadInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    planType: str = Field(min_length=1, max_length=255)
    year: Annotated[int, Field(strict=True, ge=1753, le=9999)]
    month: Annotated[int, Field(strict=True, ge=1, le=12)]
    overrideData: Annotated[bool, Field(strict=True)]

    @field_validator("planType")
    @classmethod
    def required_plan(cls, value: str) -> str:
        if not value.strip() or "\x00" in value:
            raise ValueError("Select a plan type.")
        return value


def _premium_identity() -> str | None:
    identity = get_settings().benefits_premium_load_user.strip()
    # Use an explicitly configured service identity. ASCII fits the varchar
    # limit without depending on the target database's code page.
    return identity if re.fullmatch(r"[ -~]{1,50}", identity) else None


def _write_blocked_reason(*, premium: bool = False) -> str | None:
    settings = get_settings()
    if (
        not settings.benefits_local_writes_enabled
        or engine.url.host not in {"127.0.0.1", "::1"}
    ):
        return "Benefits processing requires an explicitly enabled local SQL Server connection."
    if premium and _premium_identity() is None:
        return "Premium Load requires an approved server-side user identity."
    return None


def _execute_benefits_procedure(statement: str, params: tuple, error_message: str) -> None:
    if not _write_lock.acquire(blocking=False):
        raise HTTPException(409, "A Benefits operation is already processing.")
    try:
        with engine.begin() as connection:
            with database_cursor(connection, get_settings().scheduler_db_timeout_seconds, driver_cursor=True) as cursor:
                cursor.execute(statement, *params)
                # Surface errors in trailing statements before the transaction commits.
                while cursor.nextset():
                    pass
    except (SQLAlchemyError, OdbcError):
        raise HTTPException(500, error_message) from None
    finally:
        _write_lock.release()


def _class_options(response: Response, error_message: str):
    response.headers["Cache-Control"] = "no-store"
    try:
        with lookup_engine.connect() as connection, database_timeout(connection, get_settings().scheduler_db_timeout_seconds):
            years = connection.execute(text(_queries["9"])).scalars().all()
            classes = connection.execute(text(_queries["4"])).all()
    except (SQLAlchemyError, OdbcError):
        raise HTTPException(503, error_message) from None
    return {
        "years": sorted(years, reverse=True),
        "benefitTypes": [{"value": code, "label": description} for code, description in classes],
    }


@router.get("/reconcile/options")
def reconcile_options(response: Response):
    return _class_options(response, "Unable to load Benefits Reconciliation options.")


@router.get("/carry-forward/options")
def carry_forward_options(response: Response):
    return {
        **_class_options(response, "Unable to load Process Carry Forward options."),
        "writeBlockedReason": _write_blocked_reason(),
    }


@router.post("/carry-forward")
def submit_carry_forward(payload: CarryForwardInput, response: Response):
    if reason := _write_blocked_reason():
        raise HTTPException(503, reason)
    response.headers["Cache-Control"] = "no-store"
    _execute_benefits_procedure(
        _carry_forward_call, (payload.year, payload.planCategory, payload.thresholdAmount),
        "Carry Forward did not confirm completion.",
    )
    return {"status": "completed", "year": payload.year, "planCategory": payload.planCategory}


@router.get("/premium-load/options")
def premium_load_options(response: Response):
    response.headers["Cache-Control"] = "no-store"
    try:
        with lookup_engine.connect() as connection, database_timeout(connection, get_settings().scheduler_db_timeout_seconds):
            years = connection.execute(text(_queries["9"])).scalars().all()
            months = connection.execute(text(_queries["10"])).all()
    except (SQLAlchemyError, OdbcError):
        raise HTTPException(503, "Unable to load Premium Load options.") from None
    return {
        "years": sorted(years, reverse=True),
        "months": [{"value": str(month), "label": label} for month, label in months if month is not None],
        "writeBlockedReason": _write_blocked_reason(premium=True),
    }


@router.post("/premium-load")
def submit_premium_load(payload: PremiumLoadInput, response: Response):
    if reason := _write_blocked_reason():
        raise HTTPException(503, reason)
    identity = _premium_identity()
    if identity is None:
        raise HTTPException(503, "Premium Load requires an approved server-side user identity.")
    response.headers["Cache-Control"] = "no-store"
    _execute_benefits_procedure(
        _premium_load_call,
        (payload.planType, payload.year, payload.month, "Y" if payload.overrideData else "N", identity),
        "Premium Load did not confirm completion.",
    )
    return {"status": "completed", **payload.model_dump()}


@router.get("/premium-load/plan-types")
def premium_plan_types(
    response: Response,
    year: Annotated[int, Query(ge=1, le=9999)],
    month: Annotated[int, Query(ge=1, le=12)],
    override: bool = False,
):
    response.headers["Cache-Control"] = "no-store"
    # This switch belongs to Query 11. It does not establish a procedure run flag.
    params = {"OPT_YEAR": year, "OPT_MONTH": month, "OPT_CHECK": "Y" if override else "N"}
    try:
        with lookup_engine.connect() as connection, database_timeout(connection, get_settings().scheduler_db_timeout_seconds):
            classes = connection.execute(_plan_types_statement, params).all()
    except (SQLAlchemyError, OdbcError):
        raise HTTPException(503, "Unable to load Premium Load plan types.") from None
    return [{"value": code, "label": description} for code, description in classes]


@router.post("/reconcile/search")
def search_reconciliation(filters: ReconcileSearch, response: Response):
    response.headers["Cache-Control"] = "no-store"
    params = {
        "CLIENT_ID": Decimal(filters.clientId),
        "EMP_ID": filters.employeeId,
        "IYEAR": filters.year,
        "BEN_CLASS_ID": filters.benefitType,
        # Query 2 bypasses BEN_YEAR only when FLAG is Y. The form always selects a year.
        "FLAG": "N",
    }
    try:
        with engine.connect() as connection, database_timeout(connection, get_settings().scheduler_db_timeout_seconds):
            result = connection.execute(_search_statement, params)
            columns = list(result.keys())
            rows = [
                [str(value) if isinstance(value, Decimal) else value for value in row]
                for row in result
            ]
    except (SQLAlchemyError, OdbcError):
        # DBAPI error context can contain employee identifiers and bound values.
        raise HTTPException(503, "Unable to search Benefits Reconciliation records.") from None
    return {"columns": columns, "rows": rows}
