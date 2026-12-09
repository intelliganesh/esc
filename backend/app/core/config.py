from functools import lru_cache
from pathlib import Path
import re
from typing import Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BACKEND_DIR = Path(__file__).resolve().parents[2]
SQL_IDENTIFIER = r"[A-Za-z_][A-Za-z0-9_]{0,127}"


class Settings(BaseSettings):
    app_name: str = "ESC API"
    environment: str = "development"
    api_v1_prefix: str = "/api/v1"
    cors_origins_value: str = Field("http://localhost:5173", validation_alias="CORS_ORIGINS")
    db_dialect: str = "mssql"
    db_host: str = "127.0.0.1"
    db_port: int = 1433
    db_name: str = "ecs"
    db_user: str = "sa"
    db_password: str = "change-me"
    db_connect_timeout_seconds: int = Field(10, ge=1, le=60)
    db_pool_timeout_seconds: int = Field(10, ge=1, le=60)
    mssql_driver: str = "ODBC Driver 18 for SQL Server"
    mssql_trust_server_certificate: bool = True
    scheduler_enabled: bool = True
    retirement_scheduler_enabled: bool = True
    payroll_scheduler_enabled: bool = False
    process_validator_scheduler_enabled: bool = False
    scheduler_timezone: str = "UTC"
    scheduler_state_dir: Path | None = None
    scheduler_coordination_key: str | None = None
    scheduler_workers_per_module: int = Field(2, ge=1, le=4)
    scheduler_db_timeout_seconds: int = Field(30, ge=1, le=300)
    benefits_local_writes_enabled: bool = False
    benefits_reconciliation_writes_enabled: bool | None = None
    benefits_premium_load_user: str = ""
    benefits_reconciliation_user: str = ""
    scheduler_mail_max_attempts: int = Field(3, ge=1, le=5)
    scheduler_mail_retry_seconds: int = Field(60, ge=30, le=3600)
    process_validator_schedule_time: str | None = None
    process_validator_biweekly_anchor: str | None = None
    audit_delivery_journal_enabled: bool = True
    scheduler_notification_batch_seconds: int = Field(60, ge=10, le=300)
    report_input_dir: Path = Path("report-input")
    report_output_dir: Path = Path("report-output")
    error_log_file: Path = Path("logs/errors.log")
    error_log_max_bytes: int = Field(10 * 1024 * 1024, ge=1024)
    error_log_backup_count: int = Field(5, ge=1)
    retirement_report_procedure: str = "dbo.usp_CompanyPayrollReport"
    payroll_report_procedure: str = "dbo.payrolljobbuilder"
    process_validator_notification_procedure: str = "dbo.syd_audit_return_data"
    retirement_header_source: Literal["DETAIL_ALIGNED", "SAVED_H"] = "DETAIL_ALIGNED"
    mail_enabled: bool = False
    mail_mailer: Literal["smtp"] = "smtp"
    mail_host: str = "smtp.gmail.com"
    mail_port: int = Field(465, ge=1, le=65535)
    mail_username: str = ""
    mail_password: SecretStr = SecretStr("")
    mail_encryption: Literal["ssl", "tls"] = "ssl"
    mail_from_address: str = ""
    mail_from_name: str = "ESC Retirement Builder"

    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", case_sensitive=False, extra="ignore")

    @field_validator('scheduler_timezone')
    @classmethod
    def scheduler_zone(cls, value):
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
        try:
            ZoneInfo(value.strip())
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError('Choose a valid IANA scheduler timezone, for example Asia/Kolkata.') from exc
        return value.strip()

    @field_validator('process_validator_schedule_time')
    @classmethod
    def audit_schedule_time(cls, value):
        if value is None or not value.strip():
            return None
        if not re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]', value):
            raise ValueError('Use HH:MM in 24-hour time for Process Validator scheduling.')
        return value

    @field_validator('process_validator_biweekly_anchor')
    @classmethod
    def audit_anchor(cls, value):
        if value is not None and not value.strip():
            return None
        if value is not None:
            from datetime import date
            if date.fromisoformat(value).weekday() != 0:
                raise ValueError('Process Validator biweekly anchor must be a Monday.')
        return value

    @field_validator("retirement_report_procedure", "payroll_report_procedure", "process_validator_notification_procedure")
    @classmethod
    def validate_report_procedure(cls, value: str, info) -> str:
        name = value.strip()
        if not re.fullmatch(rf"{SQL_IDENTIFIER}(?:\.{SQL_IDENTIFIER})?", name):
            raise ValueError(f"{info.field_name.upper()} must be a procedure name or schema.procedure.")
        return name if "." in name else f"dbo.{name}"

    @model_validator(mode="after")
    def validate_mail_settings(self):
        if self.mail_enabled and not all((
            self.mail_host.strip(), self.mail_username.strip(),
            self.mail_password.get_secret_value().strip(), self.mail_from_address.strip(),
        )):
            raise ValueError("Set MAIL_HOST, MAIL_USERNAME, MAIL_PASSWORD and MAIL_FROM_ADDRESS to enable mail.")
        return self

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins_value.split(",") if origin.strip()]

    @property
    def database_url(self) -> str:
        from urllib.parse import quote_plus

        driver = quote_plus(self.mssql_driver)
        password = quote_plus(self.db_password)
        trust = "yes" if self.mssql_trust_server_certificate else "no"
        return (
            f"mssql+pyodbc://{self.db_user}:{password}@{self.db_host}:{self.db_port}/{self.db_name}"
            f"?driver={driver}&TrustServerCertificate={trust}"
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()

