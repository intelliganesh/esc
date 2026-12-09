import { TableViewport } from './TableViewport'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { SearchableSelect, EmailTagsInput } from './App'
import { auditRequest, auditStatus, emptyAuditCase, type AuditCase, type AuditCaseInput, type AuditCaseSummary, type AuditFrequency, type AuditRunResult, type AuditNotificationBatch } from './processValidatorApi'
import { emailAddresses, validEmail } from './retirementBuilder'

const casesPerPage = 10
const columns = ['Audit Name', 'Mail Subject', 'Frequency', 'Status']
type Controls = { Select: typeof SearchableSelect; Emails: typeof EmailTagsInput }

export function ProcessValidator({ Select, Emails }: Controls) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<number | null>(null)
  const [rows, setRows] = useState<AuditCaseSummary[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [running, setRunning] = useState(false)
  const [runResult, setRunResult] = useState<AuditRunResult | null>(null)
  const runningRef = useRef(false)
  const runRequest = useRef<{ auditId: number; key: string } | null>(null)
  const lastRunClick = useRef<{ auditId: number; at: number } | null>(null)
  const [notifying, setNotifying] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [templatePreview, setTemplatePreview] = useState<AuditCase | null>(null)
  const notificationRef = useRef(false)
  const [refresh, setRefresh] = useState(0)
  const [sort, setSort] = useState<{ column: number; direction: 1 | -1 } | null>(null)
  const isForm = pathname !== '/process-validator'
  const editing = pathname.includes('/edit')
  const title = editing ? 'Edit Audit Case' : 'Add Audit Case'
  const dashboard = () => navigate('/process-validator')
  const cells = (row: AuditCaseSummary) => [row.auditName, row.emailSubject, row.frequencyName, auditStatus(row.status)]
  useEffect(() => {
    setSelected(null); setPage(1)
    if (isForm) return
    const controller = new AbortController()
    setStatus('loading'); setError('')
    auditRequest<AuditCaseSummary[]>('/audit-cases', { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setRows(result); setStatus('ready') } })
      .catch(reason => { if (!controller.signal.aborted) { setRows([]); setError(reason instanceof Error ? reason.message : 'Unable to load Audit Cases.'); setStatus('error') } })
    return () => controller.abort()
  }, [pathname, isForm, refresh])
  const visible = rows.filter(row => cells(row).every((cell, index) => cell.toLowerCase().includes((filters[index] ?? '').toLowerCase())))
  if (sort) visible.sort((a, b) => cells(a)[sort.column].localeCompare(cells(b)[sort.column]) * sort.direction)
  const pageCount = Math.max(1, Math.ceil(visible.length / casesPerPage))
  const currentPage = Math.min(page, pageCount)
  const firstIndex = (currentPage - 1) * casesPerPage
  const pageRows = visible.slice(firstIndex, firstIndex + casesPerPage)
  const range = pageRows.length === 1 ? firstIndex + 1 : `${firstIndex + 1}–${firstIndex + pageRows.length}`
  const selectedRow = pageRows.find(row => row.id === selected)
  const goToPage = (next: number) => { setPage(next); setSelected(null) }
  const previewNotificationTemplate = async () => {
    if (!selectedRow || notificationRef.current || runningRef.current) return
    notificationRef.current = true; setNotifying(true); setError('')
    try {
      const result = await auditRequest<AuditCase>(`/audit-cases/${selectedRow.id}`)
      setTemplatePreview(result)
      setPreviewOpen(true)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to load the notification template.'); setTemplatePreview(null) }
    finally { notificationRef.current = false; setNotifying(false) }
  }
  const runSelected = async () => {
    if (!selectedRow || runningRef.current || notificationRef.current) return
    const now = performance.now()
    if (lastRunClick.current?.auditId === selectedRow.id && now - lastRunClick.current.at < 750) return
    lastRunClick.current = { auditId: selectedRow.id, at: now }
    runningRef.current = true; setRunning(true); setError(''); setNotice(''); setRunResult(null)
    try {
      if (runRequest.current?.auditId !== selectedRow.id) {
        const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
        runRequest.current = { auditId: selectedRow.id, key }
      }
      const result = await auditRequest<AuditRunResult>(`/audit-cases/${selectedRow.id}/run`, {
        method: 'POST', headers: { 'Idempotency-Key': runRequest.current.key },
      })
      runRequest.current = null // A later deliberate Run starts a new execution.
      setRunResult(result)
      setTemplatePreview(null)
      setPreviewOpen(false)
      const summary = `Audit Case “${result.auditName}” completed. ${result.rowCount} matching rows.`
      if (result.notificationError) {
        setNotice(`${summary} Results were saved.`)
        setError(`Automatic notification failed: ${result.notificationError}`)
      } else if (result.notificationBatch) {
        setNotice(`${summary} ${result.notificationBatch.accepted} messages accepted by the mail server across all pending audits. ${result.notificationBatch.failedAudits.length} audits need retry.`)
      } else setNotice(`${summary} Mail is disabled; no email was sent.`)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to run Audit Case.') }
    finally { runningRef.current = false; setRunning(false) }
  }
  return <>
  {isForm ? <section className="wizard-card audit-form-card" aria-labelledby="audit-form-title">
    <div className="card-heading"><h2 id="audit-form-title">{title}</h2></div>
    <AuditCaseForm key={pathname} Select={Select} Emails={Emails} editId={editing ? Number(pathname.split('/').pop()) : undefined} onCancel={dashboard} onSaved={row => { setFilters({}); setNotice(`Audit Case “${row.auditName}” saved successfully.`); dashboard() }} />
  </section> : <section className="dashboard-card" aria-labelledby="audit-list-title">
    <div className="dashboard-actions"><h2 id="audit-list-title" className="audit-list-title">Audit Cases</h2>
      <button type="button" className="button button-primary" disabled={running || notifying} onClick={() => { setNotice(''); navigate('/process-validator/audit-cases/new') }}>Add</button>
      <button type="button" className="button button-primary" disabled={running || notifying || !selectedRow || status !== 'ready'} onClick={() => { setNotice(''); if (selectedRow) navigate(`/process-validator/audit-cases/edit/${selectedRow.id}`) }}>Edit</button>
      <button type="button" className="button button-primary" disabled={running || notifying || !selectedRow || status !== 'ready'} aria-busy={running} onClick={() => void runSelected()}>{running ? 'Running…' : 'Run'}</button>
    </div>
    <div className="audit-notification-actions">
      <span>Email template</span>
      <button type="button" className="button button-light" disabled={running || notifying || !selectedRow || status !== 'ready'} onClick={() => void previewNotificationTemplate()}>{notifying ? 'Processing…' : 'Preview Notifications'}</button>
    </div>
    {notice && <p className="dashboard-action-message" role="status">{notice}</p>}
    {error && <div className="dashboard-action-message" role="alert">{error} <button type="button" className="button button-light" onClick={() => setRefresh(value => value + 1)}>Retry</button></div>}
    <TableViewport className="jobs-table-wrap" role="region" aria-label="Audit Cases table" tabIndex={0}><table className="jobs-table audit-table"><caption className="sr-only">Audit Cases</caption>
      <thead><tr><th scope="col" className="jobs-select-column"><span className="sr-only">Selection</span></th>
        {columns.map((column, index) => <th scope="col" key={column} aria-sort={sort?.column === index ? sort.direction === 1 ? 'ascending' : 'descending' : 'none'}><div className="table-heading-sort">
          <button type="button" className="table-sort-button" aria-label={`Sort by ${column}`} onClick={() => { setSelected(null); setPage(1); setSort(current => ({ column: index, direction: current?.column === index && current.direction === 1 ? -1 : 1 })) }}>{column}<span aria-hidden="true"> ↕</span></button>
          <input aria-label={`Filter ${column}`} value={filters[index] ?? ''} onChange={event => { setFilters(current => ({ ...current, [index]: event.target.value })); setSelected(null); setPage(1) }} />
        </div></th>)}
      </tr></thead>
      <tbody>{status === 'ready' && visible.length ? pageRows.map(row => <tr key={row.id} className={selected === row.id ? 'selected-row' : undefined}>
        <td className="jobs-select-cell"><input type="checkbox" checked={selected === row.id} aria-label={`Select ${row.auditName}`} onChange={() => setSelected(current => current === row.id ? null : row.id)} /></td>
        <td><button type="button" className="file-name-link" onClick={() => navigate(`/process-validator/audit-cases/edit/${row.id}`)}>{row.auditName}</button></td>
        <td>{row.emailSubject}</td><td>{row.frequencyName}</td><td className="table-status">{auditStatus(row.status)}</td>
      </tr>) : <tr><td colSpan={5} className="audit-empty">{status === 'loading' ? 'Loading Audit Cases…' : status === 'error' ? 'Audit Cases could not be loaded.' : Object.values(filters).some(Boolean) ? 'No matching audit cases.' : 'No audit cases to display.'}</td></tr>}</tbody>
    </table></TableViewport>
    {status === 'ready' && visible.length > 0 && <nav className="jobs-pagination" aria-label="Audit Case list pagination">
      <span aria-live="polite">{range} of {visible.length} {visible.length === 1 ? 'audit case' : 'audit cases'}</span>
      <div className="jobs-pagination-controls">
        <button type="button" className="button button-light" aria-label="Previous page" disabled={currentPage === 1} onClick={() => goToPage(currentPage - 1)}>Previous</button>
        <span>Page {currentPage} of {pageCount}</span>
        <button type="button" className="button button-light" aria-label="Next page" disabled={currentPage === pageCount} onClick={() => goToPage(currentPage + 1)}>Next</button>
      </div>
    </nav>}
    {previewOpen && templatePreview && <NotificationPreview template={templatePreview} onBack={() => setPreviewOpen(false)} />}
    {runResult && <section className="audit-run-results" aria-labelledby="audit-run-title">
      <h2 id="audit-run-title">Results: {runResult.auditName}</h2>
      <p>Run {runResult.runId} · {runResult.rowCount} matching rows{runResult.previewTruncated ? ' · Showing the first 100 rows' : ''}</p>
      <TableViewport className="jobs-table-wrap" role="region" aria-label="Audit result preview" tabIndex={0}>
        <table className="jobs-table"><thead><tr>{runResult.columns.map(column => <th key={column}>{column}</th>)}</tr></thead>
          <tbody>{runResult.previewRows.length ? runResult.previewRows.map((row, index) => <tr key={index}>{row.map((value, col) => <td key={col}>{value === null ? '' : String(value)}</td>)}</tr>) : <tr><td colSpan={runResult.columns.length}>No matching rows.</td></tr>}</tbody>
        </table>
      </TableViewport>
    </section>}
  </section>}
  </>
}

function AuditCaseForm({ Select, Emails, onCancel, onSaved, editId }: Pick<Controls, 'Select' | 'Emails'> & { onCancel: () => void; onSaved: (row: AuditCase) => void; editId?: number }) {
  const [values, setValues] = useState<AuditCaseInput>(emptyAuditCase)
  const [frequencies, setFrequencies] = useState<AuditFrequency[]>([])
  const [toDraft, setToDraft] = useState('')
  const [ccDraft, setCcDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [retry, setRetry] = useState(0)
  const savingRef = useRef(false)
  const errorRef = useRef<HTMLDivElement>(null)
  const initialFailed = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError(''); initialFailed.current = false
    const load = async () => {
      if (editId !== undefined && (!Number.isSafeInteger(editId) || editId <= 0)) throw new Error('Return to the list and select an Audit Case to edit.')
      const [options, row] = await Promise.all([
        auditRequest<AuditFrequency[]>('/frequencies', { signal: controller.signal }),
        editId === undefined ? Promise.resolve(null) : auditRequest<AuditCase>(`/audit-cases/${editId}`, { signal: controller.signal }),
      ])
      if (!controller.signal.aborted) {
        setFrequencies(options)
        if (row) setValues({ auditName: row.auditName, frequency: row.frequency, description: row.description, emailSubject: row.emailSubject, emailBody: row.emailBody, sqlKey: row.sqlKey, sqlStatement: row.sqlStatement, to: row.to, cc: row.cc })
        if (!options.length) { initialFailed.current = true; setError('No frequencies are configured in local ecs. Populate the approved frequency catalog before saving.') }
      }
    }
    load().catch(reason => { if (!controller.signal.aborted) { initialFailed.current = true; setError(reason instanceof Error ? reason.message : 'Unable to load Audit Case.') } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [editId, retry])
  useEffect(() => { if (error) errorRef.current?.focus() }, [error])
  const change = (key: keyof AuditCaseInput, value: string) => setValues(current => ({ ...current, [key]: value }))
  const merged = { ...values, to: [...new Set([...emailAddresses(values.to), ...emailAddresses(toDraft)])].join(', '), cc: [...new Set([...emailAddresses(values.cc), ...emailAddresses(ccDraft)])].join(', ') }
  const errors: Partial<Record<keyof AuditCaseInput, string>> = {}
  for (const key of ['auditName', 'frequency', 'emailSubject', 'emailBody', 'sqlKey', 'sqlStatement', 'to'] as const) if (!merged[key].trim()) errors[key] = 'This field is required.'
  for (const key of ['to', 'cc'] as const) {
    if (emailAddresses(merged[key]).some(email => !validEmail(email))) errors[key] = 'Enter valid email addresses.'
    if (merged[key].length > 500) errors[key] = 'Email addresses must fit within 500 characters.'
  }
  const fieldError = (key: keyof AuditCaseInput) => attempted && errors[key] ? <span id={`audit-${key}-error`} className="field-error" role="alert">{errors[key]}</span> : null
  const invalid = (key: keyof AuditCaseInput) => !!(attempted && errors[key])
  const described = (key: keyof AuditCaseInput) => invalid(key) ? `audit-${key}-error` : undefined
  const save = async () => {
    if (savingRef.current || loading || initialFailed.current) return
    setAttempted(true)
    if (Object.keys(errors).length) { setError('Complete the required fields and correct the highlighted values.'); return }
    savingRef.current = true; setSaving(true); setError('')
    try {
      const row = await auditRequest<AuditCase>(editId === undefined ? '/audit-cases' : `/audit-cases/${editId}`, { method: editId === undefined ? 'POST' : 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(merged) })
      onSaved(row)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to save Audit Case.') }
    finally { savingRef.current = false; setSaving(false) }
  }
  return <form className="form-step general-form audit-form" onSubmit={event => { event.preventDefault(); void save() }}>
    {loading && <p className="dashboard-action-message" role="status">Loading Audit Case settings…</p>}
    {error && <div className="dashboard-action-message" role="alert" ref={errorRef} tabIndex={-1}>{error}{initialFailed.current && <button type="button" className="button button-light" onClick={() => setRetry(value => value + 1)}>Retry</button>}</div>}
    <fieldset className="audit-form-fields" disabled={loading || saving || initialFailed.current}>
      <div className="general-form-content"><div className="general-fields">
        <label className="general-field" htmlFor="audit-name">Audit Name<input id="audit-name" name="auditName" maxLength={50} value={values.auditName} onChange={event => change('auditName', event.target.value)} aria-invalid={invalid('auditName')} aria-describedby={described('auditName')} />{fieldError('auditName')}</label>
        <div className="general-field"><span>Frequency</span><Select ariaLabel="Frequency" options={frequencies.map(option => option.value)} optionLabels={Object.fromEntries(frequencies.map(option => [option.value, option.label]))} value={values.frequency} onValueChange={value => change('frequency', value)} placeholder="Select frequency" clearLabel="Select frequency" includeSavedOption={false} optionsLoading={loading} errorId={described('frequency')} />{fieldError('frequency')}</div>
        <label className="general-field audit-wide" htmlFor="audit-description">Description<textarea id="audit-description" name="description" maxLength={500} rows={3} value={values.description} onChange={event => change('description', event.target.value)} /></label>
        <label className="general-field audit-wide" htmlFor="audit-subject">Email Subject<input id="audit-subject" name="emailSubject" maxLength={200} value={values.emailSubject} onChange={event => change('emailSubject', event.target.value)} aria-invalid={invalid('emailSubject')} aria-describedby={described('emailSubject')} />{fieldError('emailSubject')}</label>
        <label className="general-field audit-wide" htmlFor="audit-body">Email Body<textarea id="audit-body" name="emailBody" maxLength={1000} rows={5} value={values.emailBody} onChange={event => change('emailBody', event.target.value)} aria-invalid={invalid('emailBody')} aria-describedby={['audit-body-help', described('emailBody')].filter(Boolean).join(' ')} /><small id="audit-body-help" className="general-field-help">Use numbered placeholders such as #3# to reference SQL result column values.</small>{fieldError('emailBody')}</label>
        <label className="general-field audit-wide" htmlFor="audit-key">SQL Key<input id="audit-key" name="sqlKey" maxLength={500} value={values.sqlKey} onChange={event => change('sqlKey', event.target.value)} aria-invalid={invalid('sqlKey')} aria-describedby={described('sqlKey')} />{fieldError('sqlKey')}</label>
        <label className="general-field audit-wide" htmlFor="audit-sql">SQL Statement<textarea id="audit-sql" className="audit-sql" name="sqlStatement" maxLength={5000} rows={8} spellCheck={false} value={values.sqlStatement} onChange={event => change('sqlStatement', event.target.value)} aria-invalid={invalid('sqlStatement')} aria-describedby={described('sqlStatement')} />{fieldError('sqlStatement')}</label>
        <div className="general-field audit-wide"><span>To</span><Emails ariaLabel="To email address" value={values.to} draft={toDraft} validate={attempted} errorId={described('to')} onChange={(value, draft) => { change('to', value); setToDraft(draft) }} />{fieldError('to')}</div>
        <div className="general-field audit-wide"><span>CC</span><Emails ariaLabel="CC email address" value={values.cc} draft={ccDraft} validate={attempted} errorId={described('cc')} onChange={(value, draft) => { change('cc', value); setCcDraft(draft) }} />{fieldError('cc')}</div>
      </div></div>
    </fieldset>
    <div className="step-footer"><button type="button" className="button button-light" disabled={saving} onClick={onCancel}>Cancel</button><button type="submit" className="button button-primary" disabled={loading || saving || initialFailed.current} aria-busy={saving}>{saving ? 'Saving…' : 'Save'}</button></div>
  </form>
}

export function NotificationPreview({ batch, template, onBack }: { batch?: AuditNotificationBatch; template?: AuditCase; onBack: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog ref={dialog} className="audit-preview-modal" aria-labelledby="audit-preview-title" aria-describedby="audit-preview-scope" onCancel={event => { event.preventDefault(); onBack() }}>
    <header className="audit-preview-header"><h2 id="audit-preview-title">{template ? 'Email Template Preview' : 'Notification Preview'}</h2><p id="audit-preview-scope">{template ? `${template.auditName} — saved template only. No audit is run and no email is sent.` : 'All pending audits — preview only. No email is sent.'}</p></header>
    <div className="audit-preview-body">
      {template && <article className="audit-notification-preview">
        <h3>{template.emailSubject}</h3>
        <p><strong>To:</strong> {template.to || 'Not configured'}<br /><strong>CC:</strong> {template.cc || 'None'}</p>
        <p className="general-field-help">Placeholders such as #1# and #3# are replaced with values from SQL result columns 1 and 3 when the audit runs.</p>
        <div className="audit-mail-body">{template.emailBody}</div>
      </article>}
      {batch && !batch.notifications.length && <p>No pending notifications to preview. Notifications already processed are not shown here.</p>}
      {batch?.notifications.map((mail, index) => <article className="audit-notification-preview" key={index}>
        <h3>Audit {mail.auditId}: {mail.subject}</h3>
        <p><strong>To:</strong> {mail.to.join(', ')}<br /><strong>CC:</strong> {mail.cc.join(', ') || 'None'}</p>
        <div className="audit-mail-body">{mail.body}</div>
      </article>)}
    </div>
    <footer className="audit-preview-footer"><button type="button" className="button button-light" autoFocus onClick={onBack}>Back</button></footer>
  </dialog>
}
