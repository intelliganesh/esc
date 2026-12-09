from contextlib import nullcontext
from decimal import Decimal
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from fastapi import HTTPException, Response
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError

from app.routers import benefits_reconcile as api


FILTERS = {"clientId": "123", "employeeId": "DEMO", "year": 2026, "benefitType": "DEMO"}
PLAN = {"planId": "PL-1", "payeeId": "P-1", "planType": None}


class ReconciliationWritesTest(unittest.TestCase):
    def test_reconciliation_options_match_the_config(self):
        codes = ["D", "L", "M", "N", "O", "S", "V"]
        extra_codes = ["B", "LTD", "ZB9-RC"]
        all_types = [(code, f"Database label {code}") for code in extra_codes + codes[::-1]]
        lookup = MagicMock()
        lookup.connect.return_value.__enter__.return_value.execute.return_value.all.return_value = all_types
        with patch.object(api, "lookup_engine", lookup):
            options = api.reconcile_options(Response())
            carry_forward = api.carry_forward_options(Response())
        self.assertEqual(options["benefitTypes"], [
            {"value": code, "label": f"Database label {code}"} for code in codes
        ])
        self.assertEqual(carry_forward["benefitTypes"], options["benefitTypes"])
        self.assertEqual(carry_forward["years"], options["years"])
        self.assertEqual([option["label"] for option in options["actions"]], [
            "Select", "Write Off", "Refund", "Process", "Premium Adjust", "Carry Forward",
        ])
        self.assertEqual([option["value"] for option in options["actions"] if option["enabled"]], [
            "NC", "W", "R", "P", "A", "CF",
        ])

    def setUp(self):
        self.engine = MagicMock()
        self.engine.url.host = "127.0.0.1"
        configured_connection = self.engine.connect.return_value.execution_options.return_value
        self.connection = configured_connection.__enter__.return_value
        self.settings = SimpleNamespace(
            benefits_local_writes_enabled=True,
            benefits_reconciliation_writes_enabled=None,
            benefits_reconciliation_user="SYNTHETIC-TEST",
            scheduler_db_timeout_seconds=1,
        )
        for item in (
            patch.object(api, "engine", self.engine),
            patch.object(api, "get_settings", return_value=self.settings),
            patch.object(api, "database_timeout", return_value=nullcontext()),
        ):
            item.start()
            self.addCleanup(item.stop)
        self.edit = {
            "id": 5, "premium": "19.25", "adjustment": "-1.10",
            "originalPremium": "18.00", "originalAdjustment": None,
        }
        self.row = {
            "ID": 5, "Prem_PEO_Amt": Decimal("18.00"), "Adjust_AMT": None, "Action_Type": "NC",
            "BEN_YEAR": 2026, "BENMONTH": 2, "BEN_PLAN_ID": "PL-1", "Payee_ID": "P-1",
            "Ben_Plan_Type_Code": None,
        }

    def test_save_preserves_the_existing_action(self):
        self.connection.execute.return_value.mappings.return_value = [self.row]
        result = api.save_reconciliation(api.ReconcileSave(**FILTERS, rows=[self.edit]), Response())
        self.assertEqual(result["status"], "completed")
        self.connection.execute.assert_called_with(api._reconcile_update_statement, {
            "ID": 5, "PREM_PEO_AMT": Decimal("19.25"), "ADJUST_AMT": Decimal("-1.10"),
            "ACTION": "NC", "IN_USER": "SYNTHETIC-TEST",
        })
        self.connection.begin.return_value.__exit__.assert_called_once_with(None, None, None)

    def test_save_rejects_a_stale_edit(self):
        self.connection.execute.return_value.mappings.return_value = [{**self.row, "Prem_PEO_Amt": Decimal("7.00")}]
        with self.assertRaises(HTTPException) as error:
            api.save_reconciliation(api.ReconcileSave(**FILTERS, rows=[self.edit]), Response())
        self.assertEqual(error.exception.status_code, 409)
        self.connection.execute.assert_called_once()

    def test_save_writes_verified_action_by_itself(self):
        self.connection.execute.return_value.mappings.return_value = [self.row]
        edit = {**self.edit, "premium": "18.00", "adjustment": None, "action": "CF", "originalAction": "NC"}
        api.save_reconciliation(api.ReconcileSave(**FILTERS, rows=[edit]), Response())
        self.connection.execute.assert_called_with(api._reconcile_update_statement, {
            "ID": 5, "PREM_PEO_AMT": Decimal("18.00"), "ADJUST_AMT": None,
            "ACTION": "CF", "IN_USER": "SYNTHETIC-TEST",
        })

    def test_save_rejects_unverified_and_stale_actions(self):
        with self.assertRaises(ValidationError):
            api.ReconcileSave(**FILTERS, rows=[{**self.edit, "action": "Refund", "originalAction": "NC"}])
        self.connection.execute.return_value.mappings.return_value = [self.row]
        stale = {**self.edit, "action": "CF", "originalAction": None}
        with self.assertRaises(HTTPException) as error:
            api.save_reconciliation(api.ReconcileSave(**FILTERS, rows=[stale]), Response())
        self.assertEqual(error.exception.status_code, 409)
        self.connection.execute.assert_called_once()

    def test_add_uses_catalog_plan_and_existing_insert(self):
        search = MagicMock()
        search.__enter__.return_value.mappings.return_value = [self.row]
        plans = nullcontext([("PL-1", "Demo Plan", None, "P-1")])
        self.connection.execute.side_effect = [plans, search, MagicMock()]
        request = api.ReconcileAdd(**FILTERS, month=3, plan=PLAN, premium="20.00")
        self.assertEqual(api.add_reconciliation(request, Response())["status"], "completed")
        calls = self.connection.execute.call_args_list
        self.assertIs(calls[0].args[0], api._reconcile_plans_statement)
        statement, params = calls[-1].args
        self.assertIs(statement, api._reconcile_insert_statement)
        self.assertEqual((params["BEN_MONTH"], params["PREM_PEO_AMT"], params["USERID"]),
                         (3, Decimal("20.00"), "SYNTHETIC-TEST"))

    def test_add_reports_unavailable_plan_lookup_before_insert(self):
        self.connection.execute.side_effect = SQLAlchemyError("fixture: missing lookup")
        request = api.ReconcileAdd(**FILTERS, month=3, plan=PLAN, premium="20.00")
        with self.assertRaises(HTTPException) as error:
            api.add_reconciliation(request, Response())
        self.assertEqual(error.exception.status_code, 503)
        self.connection.execute.assert_called_once()
        self.assertIs(self.connection.execute.call_args.args[0], api._reconcile_plans_statement)

    def test_add_saves_rows_for_selected_years_in_one_transaction(self):
        search = MagicMock()
        search.__enter__.return_value.mappings.return_value = [self.row]
        plans = nullcontext([("PL-1", "Demo Plan", None, "P-1")])
        self.connection.execute.side_effect = [plans, search, MagicMock(), MagicMock()]
        request = api.ReconcileAddBatch(**FILTERS, rows=[
            {"year": 2025, "month": 2, "plan": PLAN, "premium": "20.00"},
            {"year": 2026, "month": 3, "plan": PLAN, "premium": "21.00"},
        ])
        self.assertEqual(api.add_reconciliation(request, Response())["status"], "completed")
        inserts = self.connection.execute.call_args_list[2:]
        self.assertTrue(all(call.args[0] is api._reconcile_insert_statement for call in inserts))
        self.assertEqual(
            [(call.args[1]["BEN_YEAR"], call.args[1]["BEN_MONTH"]) for call in inserts],
            [(2025, 2), (2026, 3)],
        )
        self.connection.begin.assert_called_once()

    def test_add_batch_rejects_existing_row_before_inserting_any_row(self):
        search = MagicMock()
        search.__enter__.return_value.mappings.return_value = [self.row]
        self.connection.execute.side_effect = [nullcontext([("PL-1", "Demo Plan", None, "P-1")]), search]
        request = api.ReconcileAddBatch(**FILTERS, rows=[
            {"year": 2026, "month": 3, "plan": PLAN, "premium": "21.00"},
            {"year": 2026, "month": 2, "plan": PLAN, "premium": "20.00"},
        ])
        with self.assertRaises(HTTPException) as error:
            api.add_reconciliation(request, Response())
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(self.connection.execute.call_count, 2)

    def test_write_is_blocked_for_remote_or_unconfigured_identity(self):
        for host, identity in (("192.168.10.54", "TEST"), ("127.0.0.1", "")):
            with self.subTest(host=host, identity=identity):
                self.engine.url.host = host
                self.settings.benefits_reconciliation_user = identity
                with self.assertRaises(HTTPException) as error:
                    api.save_reconciliation(api.ReconcileSave(**FILTERS, rows=[self.edit]), Response())
                self.assertEqual(error.exception.status_code, 503)
        self.engine.connect.assert_not_called()

    def test_reconciliation_can_be_enabled_without_other_benefits_writes(self):
        self.settings.benefits_local_writes_enabled = False
        self.settings.benefits_reconciliation_writes_enabled = True
        self.assertIsNone(api._reconcile_write_blocked_reason())
        self.assertIsNotNone(api._write_blocked_reason())
