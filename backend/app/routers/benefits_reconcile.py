"""Benefits Reconciliation and Benefits form lookups."""

from calendar import month_name
from datetime import date
from decimal import Decimal
from enum import Enum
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
_options_file = Path(__file__).resolve().parents[2] / "config" / "options.xml"
_queries = {
    node.attrib["sqlid"]: (node.text or "").strip()
    for node in _catalog.findall("sql")
    if node.attrib.get("sqlid") in {"2", "4", "8", "11", "12", "13"}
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
def _reconciliation_statement(query_id: str):
    return text(re.sub(
        r"'@([A-Za-z_][A-Za-z_0-9]*)'|@([A-Za-z_][A-Za-z_0-9]*)",
        lambda match: ":" + (match.group(1) or match.group(2)).upper(),
        _queries[query_id],
    ))


_reconcile_update_statement = _reconciliation_statement("8")
_reconcile_plans_statement = _reconciliation_statement("12")
_reconcile_insert_statement = _reconciliation_statement("13")


_carry_forward_call = (
    "EXEC [Syd].[dbo].[ben_reconcile_carry_forward] @year=?, @plan_category=?, @carry_forward=?"
)
_premium_load_call = (
    "EXEC [Syd].[dbo].[LOAD_PREMIUM_DATA_UPD] @BEN_CLASS=?, @IN_YEAR=?, @IN_MONTH=?, @IN_FLAG=?, @IN_USER=?"
)
_write_lock = Lock()
_threshold_amount = re.compile(r"(?:[0-9]{1,17}(?:\.[0-9]{1,2})?|\.[0-9]{1,2})")


class ReconcileSearch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    clientId: str = Field(pattern=r"^[0-9]+$", max_length=19)
    employeeId: str = Field(min_length=1, max_length=255)
    year: int = Field(ge=1, le=9999)
    benefitType: str = Field(min_length=1, max_length=20)


Money = Annotated[Decimal, Field(max_digits=19, decimal_places=2)]


class ReconcileAction(str, Enum):
    NO_ACTION = "NC"
    WRITE_OFF = "W"
    REFUND = "R"
    PROCESS = "P"
    PREMIUM_ADJUST = "A"
    CARRY_FORWARD = "CF"


def _reconcile_action_options(root: ET.Element) -> list[dict]:
    verified_codes = {action.value for action in ReconcileAction}
    return [
        {"value": value, "label": label, "enabled": value in verified_codes}
        for option in root.findall("benefitsReconciliationActions/option")
        if (value := option.get("value", "").strip()) and (label := (option.text or "").strip())
    ]


class ReconcileEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int = Field(gt=0, le=2147483647)
    premium: Money | None
    adjustment: Money | None
    originalPremium: Money | None
    originalAdjustment: Money | None
    action: ReconcileAction | None = None
    originalAction: str | None = Field(default=None, max_length=20)


class ReconcileSave(ReconcileSearch):
    rows: list[ReconcileEdit] = Field(min_length=1, max_length=100)


class ReconcilePlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    planId: str = Field(min_length=1, max_length=255)
    payeeId: str | None = Field(max_length=20)
    planType: str | None = Field(max_length=20)


class ReconcileAddEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    year: int = Field(ge=1, le=9999)
    month: int = Field(ge=1, le=12)
    plan: ReconcilePlan
    premium: Money


class ReconcileAdd(ReconcileSearch, ReconcileAddEntry):
    pass


class ReconcileAddBatch(ReconcileSearch):
    rows: list[ReconcileAddEntry] = Field(min_length=1, max_length=100)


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
        normalized = value.strip(" \t")
        if not _threshold_amount.fullmatch(normalized):
            raise ValueError("Enter a nonnegative threshold amount with up to two decimal places.")
        return normalized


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


def _reconcile_identity() -> str | None:
    identity = get_settings().benefits_reconciliation_user.strip()
    return identity if re.fullmatch(r"[ -~]{1,50}", identity) else None


def _reconcile_write_blocked_reason() -> str | None:
    settings = get_settings()
    enabled = settings.benefits_reconciliation_writes_enabled
    if enabled is None:
        enabled = settings.benefits_local_writes_enabled
    if not enabled or engine.url.host not in {"127.0.0.1", "::1"}:
        return "Reconciliation processing requires an explicitly enabled local SQL Server connection."
    if _reconcile_identity() is None:
        return "Reconciliation requires an approved server-side user identity."
    return None


def _execute_benefits_procedure(
    statement: str, params: tuple, error_message: str, *, normal_load: PremiumLoadInput | None = None,
) -> int | None:
    if not _write_lock.acquire(blocking=False):
        raise HTTPException(409, "A Benefits operation is already processing.")
    try:
        timeout = get_settings().scheduler_db_timeout_seconds
        # Query 11 resolves export tables in Prism. Keep its availability check
        # and the procedure call in one transaction to protect against concurrent loads.
        procedure_engine = engine
        if normal_load is not None:
            procedure_engine = lookup_engine.execution_options(isolation_level="SERIALIZABLE")
        with procedure_engine.begin() as connection:
            if normal_load is not None:
                with database_timeout(connection, timeout):
                    available = connection.execute(_plan_types_statement, {
                        "OPT_YEAR": normal_load.year, "OPT_MONTH": normal_load.month, "OPT_CHECK": "N",
                    }).scalars().all()
                if normal_load.planType not in available:
                    raise HTTPException(
                        409, "This plan type is already loaded or unavailable for the selected month and year.",
                    )
            with database_cursor(connection, timeout, driver_cursor=True) as cursor:
                cursor.execute(statement, *params)
                # Normal Load has one INSERT. An unavailable or ambiguous
                # driver row count cannot confirm whether it inserted rows.
                counts: set[int] = set()
                while True:
                    if normal_load is not None:
                        row_count = cursor.rowcount
                        if row_count >= 0:
                            counts.add(row_count)
                    # Surface trailing SQL errors before committing.
                    if not cursor.nextset():
                        break
            return counts.pop() if len(counts) == 1 else None
    except (SQLAlchemyError, OdbcError):
        raise HTTPException(500, error_message) from None
    finally:
        _write_lock.release()


def _benefits_years() -> list[int]:
    return list(range(2016, date.today().year + 2))


def _benefit_type_options(root: ET.Element, classes) -> list[dict]:
    labels = dict(classes)
    return [
        {"value": code, "label": labels[code]}
        for entry in root.findall("benefitsReconciliationTypes/option")
        if (code := entry.get("value", "").strip()) in labels
    ]


def _class_options(response: Response, error_message: str, root: ET.Element):
    response.headers["Cache-Control"] = "no-store"
    try:
        with lookup_engine.connect() as connection, database_timeout(connection, get_settings().scheduler_db_timeout_seconds):
            classes = connection.execute(text(_queries["4"])).all()
    except (SQLAlchemyError, OdbcError):
        raise HTTPException(503, error_message) from None
    return {
        "years": _benefits_years(),
        "benefitTypes": _benefit_type_options(root, classes),
    }


@router.get("/reconcile/options")
def reconcile_options(response: Response):
    root = ET.parse(_options_file).getroot()
    return {
        **_class_options(response, "Unable to load Benefits Reconciliation options.", root),
        "writeBlockedReason": _reconcile_write_blocked_reason(),
        "actions": _reconcile_action_options(root),
    }


@router.get("/carry-forward/options")
def carry_forward_options(response: Response):
    root = ET.parse(_options_file).getroot()
    return {
        **_class_options(response, "Unable to load Process Carry Forward options.", root),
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
    return {
        "years": _benefits_years(),
        "months": [{"value": str(month), "label": month_name[month]} for month in range(1, 13)],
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
    affected_rows = _execute_benefits_procedure(
        _premium_load_call,
        (payload.planType, payload.year, payload.month, "Y" if payload.overrideData else "N", identity),
        "Premium Load did not confirm completion.",
        normal_load=None if payload.overrideData else payload,
    )
    return {"status": "completed", **payload.model_dump(), "affectedRows": affected_rows}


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
    return _benefit_type_options(ET.parse(_options_file).getroot(), classes)


def _reconcile_filters(filters: ReconcileSearch) -> dict:
    return {
        "CLIENT_ID": Decimal(filters.clientId),
        "EMP_ID": filters.employeeId,
        "IYEAR": filters.year,
        "BEN_CLASS_ID": filters.benefitType,
        "FLAG": "N",
    }


def _reconcile_plans(connection, params: dict) -> list[dict]:
    with connection.execute(_reconcile_plans_statement, params) as result:
        return [
            {"planId": plan, "label": label or plan, "planType": plan_type, "payeeId": payee}
            for plan, label, plan_type, payee in result
            if plan
        ]


@router.post("/reconcile/plans")
def reconcile_plans(filters: ReconcileSearch, response: Response):
    if reason := _reconcile_write_blocked_reason():
        raise HTTPException(503, reason)
    response.headers["Cache-Control"] = "no-store"
    try:
        with lookup_engine.connect() as connection, database_timeout(connection, get_settings().scheduler_db_timeout_seconds):
            return _reconcile_plans(connection, _reconcile_filters(filters))
    except (SQLAlchemyError, OdbcError):
        raise HTTPException(503, "Client benefit plan lookup is unavailable in this database.") from None


@router.patch("/reconcile/rows")
def save_reconciliation(payload: ReconcileSave, response: Response):
    if reason := _reconcile_write_blocked_reason():
        raise HTTPException(503, reason)
    if len({row.id for row in payload.rows}) != len(payload.rows):
        raise HTTPException(422, "Each benefit row can be updated only once per save.")
    response.headers["Cache-Control"] = "no-store"
    try:
        with engine.connect().execution_options(isolation_level="SERIALIZABLE") as connection:
            with connection.begin(), database_timeout(connection, get_settings().scheduler_db_timeout_seconds):
                rows = {}
                for row in connection.execute(_search_statement, _reconcile_filters(payload)).mappings():
                    values = {key.lower(): value for key, value in row.items()}
                    rows[values["id"]] = values
                for edit in payload.rows:
                    current = rows.get(edit.id)
                    if current is None:
                        raise HTTPException(404, "A benefit row is no longer in these search results.")
                    amounts_changed = (
                        current["prem_peo_amt"] != edit.originalPremium or current["adjust_amt"] != edit.originalAdjustment
                    )
                    action_changed = edit.action is not None and current["action_type"] != edit.originalAction
                    if amounts_changed or action_changed:
                        raise HTTPException(409, "A benefit row has changed. Search again before saving.")
                    connection.execute(_reconcile_update_statement, {
                        "ID": edit.id,
                        "PREM_PEO_AMT": edit.premium,
                        "ADJUST_AMT": edit.adjustment,
                        "ACTION": edit.action.value if edit.action is not None else current["action_type"],
                        "IN_USER": _reconcile_identity(),
                    })
    except (SQLAlchemyError, OdbcError):
        raise HTTPException(500, "Unable to save the benefit rows.") from None
    return {"status": "completed"}


@router.post("/reconcile/rows", status_code=201)
def add_reconciliation(payload: ReconcileAdd | ReconcileAddBatch, response: Response):
    if reason := _reconcile_write_blocked_reason():
        raise HTTPException(503, reason)
    response.headers["Cache-Control"] = "no-store"
    params = _reconcile_filters(payload)
    additions = payload.rows if isinstance(payload, ReconcileAddBatch) else [payload]
    requested = set()
    for entry in additions:
        key = (entry.year, entry.month, entry.plan.planId, entry.plan.payeeId, entry.plan.planType)
        if key in requested:
            raise HTTPException(422, "Enter each year, month, and benefit plan only once.")
        requested.add(key)
    try:
        with engine.connect().execution_options(isolation_level="SERIALIZABLE") as connection:
            with connection.begin(), database_timeout(connection, get_settings().scheduler_db_timeout_seconds):
                try:
                    plans = _reconcile_plans(connection, params)
                except (SQLAlchemyError, OdbcError):
                    raise HTTPException(503, "Client benefit plan lookup is unavailable in this database.") from None
                available = {(plan["planId"], plan["payeeId"], plan["planType"]) for plan in plans}
                if any(key[2:] not in available for key in requested):
                    raise HTTPException(422, "Select a benefit plan available for this client and benefit type.")
                found_employee = False
                with connection.execute(_search_statement, {**params, "FLAG": "Y"}) as result:
                    for row in result.mappings():
                        found_employee = True
                        values = {key.lower(): value for key, value in row.items()}
                        key = (values["ben_year"], values["benmonth"], values["ben_plan_id"],
                               values["payee_id"], values["ben_plan_type_code"])
                        if key in requested:
                            raise HTTPException(409, "A reconciliation row already exists for this month and plan.")
                if not found_employee:
                    raise HTTPException(422, "Search for an existing benefit for this client, employee, and benefit type before adding a row.")
                identity = _reconcile_identity()
                for entry in additions:
                    connection.execute(_reconcile_insert_statement, {
                        **params,
                        "BEN_YEAR": entry.year,
                        "BEN_MONTH": entry.month,
                        "CLASS_ID": payload.benefitType,
                        "BEN_PLAN_ID": entry.plan.planId,
                        "PAYEE_ID": entry.plan.payeeId,
                        "BEN_PLAN_TYPE_CODE": entry.plan.planType,
                        "PREM_PEO_AMT": entry.premium,
                        "USERID": identity,
                    })
    except (SQLAlchemyError, OdbcError):
        raise HTTPException(500, "Unable to add the benefit row.") from None
    return {"status": "completed"}


@router.post("/reconcile/search")
def search_reconciliation(filters: ReconcileSearch, response: Response):
    response.headers["Cache-Control"] = "no-store"
    params = _reconcile_filters(filters)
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
