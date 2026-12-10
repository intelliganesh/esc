# ESC API reference

Source baseline: 27 November 2026. Routers, Pydantic models and runtime OpenAPI are authoritative. This guide is not permission to invoke mutation endpoints.

Default API prefix: `/api/v1` (`core/config.py`). Both builder routers are registered in `app/main.py`.

| Method | Path under `/api/v1` | Effect |
| --- | --- | --- |
| GET | `/retirement-builder/options`, `/payroll-builder/options` | Read configuration/catalog choices |
| GET | `/retirement-builder/clients`, `/payroll-builder/clients` | Read client catalog |
| GET | `/payroll-builder/pay-codes?client_id=...` | Read earning-code choices |
| GET | `/{builder}/jobs` | Read job list |
| GET | `/{builder}/jobs/{job_id}` | Read saved job details |
| POST | `/{builder}/jobs` | Create configuration; database writes |
| PUT | `/{builder}/jobs/{job_id}` | Update configuration; may regenerate saved job queries |
| POST | `/{builder}/jobs/{job_id}/run` | Execute report; possible history/result/file writes and mail |

Here `{builder}` means `retirement-builder` or `payroll-builder`, not an arbitrary name. Health endpoints `/health` and `/health/db` are outside the API prefix; DB health performs a connection/read check. OpenAPI is exposed through FastAPI's `/docs` when running with the current application defaults.

## Save contract

Shared sections are `general`, `schedule`, `mapping`, `subscriptions` and `fileSettings`. Mapping rows carry dataset/column sequence, field label, source mapping, default, format, record type, position and length. Payroll also sends `wageMappings` and `grouping`. Moving wage mappings to step 5 did not change this payload contract.

Create endpoints support idempotency handling; inspect each router for header and retry semantics. Preserve the fingerprint/request contract. Update behavior preserves unrelated configuration and selectively rebuilds affected query fragments. Do not substitute POST for PUT on edits.

## Run and errors

Run accepts date-range parameters; the Retirement path also has a CSV override contract. Inspect the endpoint and content-type limits before using overrides. Download handling uses backend-provided filenames and optional structured output metadata. Frontend Excel conversion is separate from normal text downloads.

Validation, missing-job, connection and source failures return endpoint-specific HTTP errors; inspect `readSaveError` and router exceptions instead of assuming all errors have one shape. GET failures must not be represented as a successful empty catalog. No production authentication/authorization layer is supplied by the frontend demo login; see [SECURITY.md](SECURITY.md).

## Builder-specific Run contracts

Payroll manual Run requires both `start_date` and `end_date`, neither equal to the unbounded sentinel, in ascending order. Missing/sentinel/reversed dates return 422. Any nonempty request body is rejected with 415: Payroll always uses the saved procedure path and does not accept the Retirement CSV override. Retirement allows absent bounds via its sentinel contract and accepts a nonempty `text/csv` override within its source-byte limit. Do not apply Retirement's optional-date contract to Payroll.

Payroll options include `wageColumns` from mapping catalog rows whose `ApplyGroup` is yes and `groupingOptions` from query 219. `clients` delegates to the shared client lookup; pay codes use query 211 filtered to the requested client. Payroll catalog query 210 is distinct from the common formatting catalog.

Source references: [Payroll routes/models](../backend/app/routers/payroll_builder.py), [Retirement routes/models](../backend/app/routers/retirement_builder.py), [FastAPI registration](../backend/app/main.py). Run results and validation details must be checked against those models; this prose is not a full generated OpenAPI schema.

## Benefits QA remediation

| Finding | Application behavior |
| --- | --- |
| BEN-RC-02 | Reconciliation shows the applied filters when the search inputs change. Add, Save, and row edits are unavailable until the displayed results match the inputs again. |
| BEN-RC-03 | Reconciliation shows an explicit no-match message in the empty grid and preserves the read-only notice. |
| BEN-CF-05 | `POST /api/v1/benefits/carry-forward` accepts a nonnegative decimal string with up to 17 integer digits, two fractional digits, and 20 input characters. Browser and API validation agree. The form explains that the stored procedure ignores the value. |
| BEN-PL-02 | `POST /api/v1/benefits/premium-load` returns nullable `affectedRows` with its existing completion status. Normal Load has one INSERT, so a consistent driver count of zero is displayed as zero. Unknown or conflicting counts and Override runs have no reliable insert count and the UI asks users to verify changes in Reconciliation. |

### Open findings

- **BEN-CF-01, BEN-CF-02, BEN-CF-03, BEN-CF-04:** The fixed Carry Forward procedure selects a January 2022 voucher period, can count the same voucher aggregate more than once, can delete manually marked CF rows, and ignores the threshold. Redefining those rules in the application could diverge from the stored procedure and change financial amounts or which records survive. The threshold notice addresses the UI expectation only.
- **BEN-RC-01:** The fixed voucher view can multiply contributions when multiple arrears rows match. The app has no trusted contribution total to use in its place. The database logic requires DBA review.
- **BEN-PL-01, BEN-PL-03:** The fixed category check treats one reconciliation row as a loaded period. Override uses a different write path whose deletion predicate can affect still-eligible plans. Allowing a partial period to bypass the normal check could duplicate rows, and sending those runs through Override could delete rows. Both remain DBA findings.
- **BEN-X-01:** Demo sign-in does not supply a verifiable server-side identity or client entitlement. Authentication requires the approved identity source and authorization model. A browser flag, CORS rule, or audit username would not protect the endpoint. The current search API remains unprotected by application-level authentication.

## Process Validator UI-only status

The Process Validator listing and nine-field Add/Edit layouts now exist in the
frontend. No Process Validator API endpoints, data requests, save/run handlers or
backend persistence were added. Disabled actions must not be described as working
CRUD/execution. Database integration is a subsequent authorized phase.

## Process Validator configuration API implementation — 1 December 2026

Supersedes the preceding UI-only boundary: backend/app/routers/process_validator.py
now exposes GET /api/v1/process-validator/frequencies, GET/POST /audit-cases and
GET/PUT /audit-cases/{audit_id}. The router is registered in app/main.py.
Frontend ProcessValidatorScreen.tsx and processValidatorApi.ts connect list/filter/sort,
single-row selection, Add/Edit prefill, validation, Save/Cancel and error/loading
states. Frequency labels come from FREQ_NAME, including scheduling descriptions,
while stored values use FREQ_FLAG. There is no temporary replacement frequency
catalog after integration. The local frequency table must be populated separately
under explicit authorization; this implementation does not seed any data.

The original query.brl is unchanged. Queries 15–22 supply configuration operations;
only the [Syd] database qualifier is replaced by [ecs] at runtime, as explicitly
authorized. Values are bound separately using the established query preparation
pattern. Every endpoint checks settings and the existing engine URL for local ecs
before opening a connection. No queries target Syd or Syd_Testing.

Create uses queries 17/20, update 18 with 20 or 21, reads 15/16/19/22. Saves are
transactional. Because query 21 updates by AUDIT_ID, cases with more than one
notification configuration are rejected by the single-form editor rather than
overwriting all recipients. Existing notification names and status values are
retained; newly created cases have JOB_STATUS=false. USERID is written as the
service marker ESC, not a verified human identity. No visible status/user fields
were added. SQL/template text is stored as entered, not executed or expanded.

Query 23 is not called. Run remains disabled. No execution endpoint, Agent job,
SP invocation, scheduler registration, notification-state write or SMTP operation
was added. MAIL_ENABLED and other configuration were not changed. Existing demo
authentication limitations still apply; this phase adds no authorization system.

Implementation only: the user explicitly deferred all tests. No build, lint, unit
tests, browser checks, API requests or database queries were executed for this
change. The earlier UI-only SSR expectations need updating as part of the deferred
test work. This section is not a claim of a passing or live-tested flow.

## Process Validator remote GET access — 1 December 2026

Supersedes the local-only GET restriction described above. Process Validator
GET endpoints may read the configured Syd_Testing connection. Runtime qualifier
mapping replaces [Syd] with the approved configured database name; the static
query.brl, statement logic, values and SP definitions remain unchanged. Reads
use query IDs 15/16/19/22 only. Local ecs continues to support configuration CRUD;
POST/PUT against Syd_Testing return 403 before connection/writes. Other targets,
including Syd, are rejected. Settings/engine target mismatches require restart.

This does not change the shared scheduler or mail flags. Before a deliberate
restart with live credentials, separately ensure automatic schedulers and mail
are disabled; the Process Validator read guard does not control other modules.
No configuration was edited and no database connection, request, test, build or
lint was run for this change, as requested.

## Process Validator manual Run — 1 December 2026

Supersedes the earlier disabled-Run status for local manual execution only. `POST /api/v1/process-validator/audit-cases/{audit_id}/run` accepts no payload and loads the saved case. The existing connection guard requires localhost `ecs`; remote targets are rejected before connecting. `MAIL_ENABLED` must be false. Manual execution is permitted for inactive cases and does not enable their schedule.

`backend/app/process_validator_run.py` parses T-SQL using pinned `sqlglot==30.36.0` ([parser reference](https://sqlglot.com/)), rejects unsupported AST operations/multiple statements, and restricts references to the seven local PRISM.EXPORT source tables. It checks that those are base tables, executes the saved SQL text verbatim with a 30-second driver timeout, and accepts one result set with uniquely named columns. No runtime rewrite of the saved rule occurs. Limits: 10,000 rows, 10 MB serialized XML, preview of first 100 rows. Unsupported rules fail without regeneration. This intentionally limited executor is not general SQL support or a production execution permission system.

A successful transaction inserts one XML fragment snapshot into existing `ecs.dbo.SYD_AUDIT_DATA`, with MASTER_AUDIT_ID, SQL_KEY, UTC timestamp and AUDIT_FLAG=N, returning the new run ID, row count, columns, preview rows, timestamp and mailSent=false. The new bound INSERT is application code; query.brl and SP definitions are untouched. Empty results store an empty XML snapshot. Errors roll back; no partial/truncated snapshot is intentionally saved. Decimal/date values remain text in the response.

The UI enables Run for a selected row, shows busy/error/success feedback and a scrollable result preview. It guards double clicks while the request is active; separate deliberate requests create separate snapshots. Scheduling, SQL Agent creation, a run-history API and production Run support remain outside this endpoint. After saving the snapshot, MAIL_ENABLED=true now invokes the existing all-pending notification batch (including the notification SP); MAIL_ENABLED=false saves results without preparing or sending notifications. syd_audit_create_job is not called.

Verification: 12 isolated mocked backend tests, frontend build and all 34 frontend Node tests passed. Browser selected Audit Case 2 (Optout and Medical - Browser Test) and clicked Run against localhost; Run 1 returned one matching demo row and an 11-column preview. Read-only verification confirmed one XML row, flag N, unchanged disabled status and NULL JOB_ID. No mail or remote DB operation occurred. See qa-results/process-validator-local-20261201/manual_run_result.json. These checks do not certify every possible saved SQL expression.

## Process Validator notification batch — 3 December 2026

`POST /api/v1/process-validator/notifications/process` accepts `{ "send": false }` for preview (default), or `{ "send": true }` for delivery. It processes **all pending audits**, not the selected dashboard case. Configuration/run connections remain restricted to local `ecs`; remote writes are blocked. The dashboard exposes Preview Notifications as a read-only modal with Back only. There is no Send button. Run commits its snapshot first and, when MAIL_ENABLED=true, automatically calls delivery for all pending audits. With mail disabled, Run only saves results. Notification failures do not roll back the completed Run: the response includes notificationError or a notificationBatch with failedAudits. The notification endpoint remains available for compatibility; UI preview always posts send=false.

`PROCESS_VALIDATOR_NOTIFICATION_PROCEDURE=dbo.syd_audit_return_data` is a validated schema/procedure setting. The batch calls that existing SP, validates its expected output, and uses the expanded subject/body and To/CC addresses. No SQL_KEY or placeholder expansion is reimplemented. The SP may internally call return_email_data; syd_audit_create_job is not invoked and no scheduler/Agent work is added. query.brl and SP definitions remain unchanged.

Preview runs inside a savepoint and rolls back all procedure flag changes, returns prepared messages, and never opens SMTP. Sending is blocked with 409 while MAIL_ENABLED=false. For an explicit send with MAIL_ENABLED=true, the existing SMTP/SSL/TLS configuration and helper are used. Plain-text UTF-8 messages preserve subject/body and To/CC. Only after every message and recipient for an audit is accepted by SMTP does original query 23 mark its pending snapshots Y (using the approved runtime [ecs] qualifier mapping). Failed/partially refused audits remain N; no-alert snapshots may become D through the existing SP in delivery mode. SMTP acceptance is not proof of inbox delivery.

A transaction-level table lock serializes snapshot writes and batches, preventing query 23 from acknowledging snapshots created during SMTP delivery. Multiple pending snapshots for the same audit are passed together to the unchanged SP, which already reads all N snapshots and returns its UNIONed audit-level alert rows. Query 23 acknowledges the entire locked pending group only after every returned message for that audit is fully accepted; a partial failure leaves that audit pending. Missing audit references or recipients, malformed headers, unsupported SP result sets, or unexpected SP flag changes abort before SMTP. No pending snapshot is discarded, merged or manually marked to make preview succeed. The SP has global effects, so the UI labels the action all pending audits. No durable per-message outbox exists: partial sends, a connection loss with uncertain SMTP acceptance, or a database failure after SMTP can lead to duplicate messages on retry. Exactly-once delivery is not claimed; schema changes/outbox design would be separate work.

Demo SMTP settings supplied by the user replaced the active connection values in the ignored backend/.env; previous active mail connection entries were commented. MAIL_ENABLED remains false. No secrets were added to tracked documentation, example configuration or tests. Restart the backend to load edited environment settings; the task did not start/restart services or send real mail.

Verification: 30 focused mocked backend tests (manual Run plus notifications), 34 frontend Node tests, and frontend build passed. Mock cases cover mail-disabled preview/send blocking, savepoint rollback, procedure result reading, message headers/body/recipients, successful per-audit query-23 marking, SMTP/login/partial recipient failures, multi-message failures, mixed successful/failed audits, ambiguous pending batches and remote write restrictions. The real SP, live SMTP credentials, browser preview interaction and inbox delivery were not exercised for this change.

## Pending snapshot compatibility fix — 3 December 2026

Process Validator Run ignores a second click on the same audit within 750ms, in addition to its in-flight request guard. Intentional later Runs remain available; backend batches support multiple pending snapshots without rewriting SQL/SPs. The local audit with three existing pending snapshots now previews successfully without SMTP or persistent flag changes. See `qa-results/process-validator-pending-fix-20261203/REPORT.md` for scoped verification and limits.

## Automatic notification on manual Run — 3 December 2026

Run responses retain result fields and now include boolean mailSent, nullable notificationBatch and notificationError. mailSent means at least one message in the global batch was accepted by SMTP; inspect notificationBatch for accepted counts, processedAudits and failedAudits. No-alert batches can validly accept zero messages. The preview dialog scrolls its content independently with a persistent Back footer; Escape closes it. Run is manual, not automatically scheduled. SMTP acceptance/commit uncertainty and all-pending scope remain unchanged.

Preview lists pending alerts only, not sent-mail history. Successful automatic delivery can therefore leave an empty preview. Its empty message explains that already processed notifications are excluded. The modal footer resets the page footer margin so Back stays inside the dialog.

## Selected audit template preview — 3 December 2026

The dashboard Preview Notifications action now requires a selected row and calls only GET /audit-cases/{id} to display that audit's saved email subject, To/CC and body in the modal. It works before Run and after prior results have been processed, retaining original #N# placeholders with a column-position explanation. It does not invoke the validation SQL or notification SP, send mail or inspect pending flags. This replaces the dashboard's earlier all-pending-alert preview; the existing notification-processing endpoint remains unchanged. Automatic Run delivery still processes all pending audits when mail is enabled. The dialog footer remains Back only.
# Scheduler runtime safety follow-up — 3 December 2026

Process Validator Run accepts an optional `Idempotency-Key` HTTP header (1–128
printable ASCII characters). Concurrent requests for one Audit Case receive 409
while its Run is active. A completed request with the same key returns its saved
response; a new deliberate execution uses a new key. Interrupted requests are
held for review instead of replayed. The UI suppresses rapid/in-flight clicks and
reuses its key after a failed transport attempt. Coordination and responses are
stored in private application files, not new database objects. All instances must
share the configured durable state directory with functioning advisory locks.

Automatic Process Validator recovery rechecks activation. Automatic delivery
pauses the unchanged global pending batch if any pending Audit Case is disabled
or missing. It does not filter the procedure's output or acknowledge unsent work.
Manual Run/notification semantics remain unchanged; a disabled case can still be
run deliberately. An SMTP submission already in progress cannot be recalled.

`GET /health/scheduler` distinguishes `processRunning` (APScheduler running),
`workerRuntimeRunning`, `discoveryReady`, and `executionReady`. Readiness requires
enabled modules, successful discovery and valid execution metadata without review
conditions. Incomplete metadata produces degraded health. This is application
readiness evidence, not a guarantee that the next SQL/SP call will succeed.

