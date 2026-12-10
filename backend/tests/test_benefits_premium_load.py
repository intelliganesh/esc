from contextlib import nullcontext
from datetime import date
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from fastapi import HTTPException, Response
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError

from app.routers import benefits_reconcile as api


class PremiumLoadTest(unittest.TestCase):
    def setUp(self):
        self.engine = MagicMock()
        self.engine.url.host = "127.0.0.1"
        self.lookup_engine = MagicMock()
        self.transaction = self.lookup_engine.execution_options.return_value.begin.return_value
        self.connection = self.transaction.__enter__.return_value
        self.query = self.connection.execute
        self.cursor = MagicMock()
        self.cursor.rowcount = 1
        self.cursor.nextset.return_value = None
        settings = SimpleNamespace(
            benefits_local_writes_enabled=True,
            benefits_premium_load_user="SYNTHETIC-TEST",
            scheduler_db_timeout_seconds=1,
        )
        self.open_cursor = MagicMock(return_value=nullcontext(self.cursor))
        for item in (
            patch.object(api, "engine", self.engine),
            patch.object(api, "lookup_engine", self.lookup_engine),
            patch.object(api, "get_settings", return_value=settings),
            patch.object(api, "database_timeout", return_value=nullcontext()),
            patch.object(api, "database_cursor", self.open_cursor),
        ):
            item.start()
            self.addCleanup(item.stop)

    def submit(self, *, override=False):
        payload = api.PremiumLoadInput(year=2026, month=8, planType="DEMO", overrideData=override)
        return api.submit_premium_load(payload, Response())

    def test_normal_load_uses_catalog_and_procedure_in_one_transaction(self):
        self.query.return_value.scalars.return_value.all.return_value = ["DEMO"]

        self.assertEqual(self.submit()["affectedRows"], 1)

        self.lookup_engine.execution_options.assert_called_once_with(isolation_level="SERIALIZABLE")
        self.query.assert_called_once_with(api._plan_types_statement, {
            "OPT_YEAR": 2026, "OPT_MONTH": 8, "OPT_CHECK": "N",
        })
        self.open_cursor.assert_called_once_with(self.connection, 1, driver_cursor=True)
        self.cursor.execute.assert_called_once_with(api._premium_load_call, "DEMO", 2026, 8, "N", "SYNTHETIC-TEST")

        self.query.return_value.scalars.return_value.all.return_value = ["OTHER"]
        with self.assertRaises(HTTPException) as error:
            self.submit()
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(self.cursor.execute.call_count, 1)

    def test_failed_availability_check_prevents_the_load(self):
        self.query.side_effect = SQLAlchemyError("catalog unavailable")

        with self.assertRaises(HTTPException) as error:
            self.submit()

        self.assertEqual(error.exception.status_code, 500)
        self.open_cursor.assert_not_called()

    def test_override_uses_existing_procedure_path(self):
        self.assertIsNone(self.submit(override=True)["affectedRows"])

        self.lookup_engine.execution_options.assert_not_called()
        self.engine.begin.assert_called_once_with()
        self.cursor.execute.assert_called_once_with(api._premium_load_call, "DEMO", 2026, 8, "Y", "SYNTHETIC-TEST")

    def test_normal_load_distinguishes_zero_from_unknown(self):
        self.query.return_value.scalars.return_value.all.return_value = ["DEMO"]
        for reported, expected in ((0, 0), (-1, None)):
            with self.subTest(reported=reported):
                self.cursor.rowcount = reported
                self.assertEqual(self.submit()["affectedRows"], expected)

    def test_trailing_procedure_error_prevents_success(self):
        self.query.return_value.scalars.return_value.all.return_value = ["DEMO"]
        self.cursor.nextset.side_effect = SQLAlchemyError("late SQL failure")
        with self.assertRaises(HTTPException) as error:
            self.submit()
        self.assertEqual(error.exception.status_code, 500)
        self.assertIs(self.transaction.__exit__.call_args.args[0], SQLAlchemyError)

    def test_conflicting_driver_counts_are_not_reported_as_inserts(self):
        self.query.return_value.scalars.return_value.all.return_value = ["DEMO"]

        def advance_to_another_count():
            self.cursor.rowcount = 2
            self.cursor.nextset.side_effect = None
            return True

        self.cursor.nextset.side_effect = advance_to_another_count
        self.assertIsNone(self.submit()["affectedRows"])

    def test_carry_forward_validates_money_and_preserves_procedure_parameters(self):
        self.cursor.rowcount = 99

        def parse(value):
            return api.CarryForwardInput(year=2022, planCategory="D", thresholdAmount=value)

        for invalid in ("", "-1", "30.001", "99999999999999999999", "1e3", "1,000", "0\n"):
            with self.subTest(invalid=invalid), self.assertRaises(ValidationError):
                parse(invalid)
        for valid in ("0", "30.00", ".50", " \t30.00 "):
            with self.subTest(valid=valid):
                self.assertEqual(parse(valid).thresholdAmount, valid.strip())
        self.assertEqual(api.submit_carry_forward(parse("30.00"), Response())["status"], "completed")
        self.cursor.execute.assert_called_once_with(api._carry_forward_call, 2022, "D", "30.00")

    def test_calendar_options_cover_all_months_and_years_through_next_year(self):
        with patch.object(api, "date") as calendar_date:
            for year in (2026, 2027):
                calendar_date.today.return_value = date(year, 1, 1)
                options = api.premium_load_options(Response())
                self.assertEqual(options["years"], list(range(2016, year + 2)))
        self.assertEqual([month["value"] for month in options["months"]], [str(month) for month in range(1, 13)])
        self.assertEqual([month["label"] for month in options["months"]][::11], ["January", "December"])
        self.lookup_engine.connect.assert_not_called()

    def test_plan_dropdown_intersects_config_with_period_availability(self):
        lookup = self.lookup_engine.connect.return_value.__enter__.return_value
        lookup.execute.return_value.all.side_effect = [
            [("V", "Vision"), ("DEMO", "Demo Premium Load")],
            [("V", "Vision"), ("DEMO", "Demo Premium Load"), ("D", "Long Term Disability")],
        ]
        self.assertEqual(api.premium_plan_types(Response(), 2026, 8), [{"value": "V", "label": "Vision"}])
        self.assertEqual(api.premium_plan_types(Response(), 2026, 8, True), [
            {"value": "D", "label": "Long Term Disability"}, {"value": "V", "label": "Vision"},
        ])
        lookup.execute.assert_called_with(api._plan_types_statement, {"OPT_YEAR": 2026, "OPT_MONTH": 8, "OPT_CHECK": "Y"})
