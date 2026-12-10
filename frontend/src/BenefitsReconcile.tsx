import { TableViewport } from './TableViewport'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import type { SearchableSelect } from './App'
import {
  addReconciliationRows, loadReconcileOptions, loadReconciliationPlans, saveReconciliationRows, searchReconciliation,
  type ReconcileActionOption, type ReconcileAdd, type ReconcileEdit, type ReconcileFilters, type ReconcileOptions,
  type ReconcilePlan, type ReconcileResults,
} from './benefitsReconcileApi'

type Controls = { Select: typeof SearchableSelect }
type ResultColumn = { label: string; key: string; fallback?: string; amount?: boolean }
const resultColumns: ResultColumn[] = [
  { label: 'Year', key: 'BEN_YEAR' },
  { label: 'Month', key: 'BEN_MONTH', fallback: 'BENMONTH' },
  { label: 'Employee ID', key: 'EE_ID' },
  { label: 'Employee Name', key: 'EE_SORT_NAME' },
  { label: 'Plan', key: 'BEN_PLAN_DESC', fallback: 'BEN_PLAN_ID' },
  { label: 'Carrier', key: 'PAYEE_ID' },
  { label: 'Plan Type', key: 'BEN_PLAN_TYPE_CODE' },
  { label: 'Premium Amount', key: 'PREM_PEO_AMT', amount: true },
  { label: 'Employee Contribution', key: 'EE_CNTB_AMT', amount: true },
  { label: 'Employer Contribution', key: 'ER_CNTB_AMT', amount: true },
  { label: 'Adjust', key: 'ADJUST_AMT', amount: true },
  { label: 'Net', key: 'NET_AMT', amount: true },
]
// Use integer cents so the total matches the displayed amounts, including credits.
function toCents(value: ReconcileResults['rows'][number][number] | undefined) {
  const parts = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(value ?? '').trim())
  if (!parts) return null

  const [, sign, whole, fraction = ''] = parts
  const cents = BigInt(whole) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'))
  const rounded = cents + (fraction[2] >= '5' ? 1n : 0n)
  return sign === '-' ? -rounded : rounded
}

function formatCents(cents: bigint) {
  const amount = cents < 0n ? -cents : cents
  return `${cents < 0n ? '-' : ''}${amount / 100n}.${String(amount % 100n).padStart(2, '0')}`
}

type ResultsProps = Controls & {
  results: ReconcileResults
  filters?: ReconcileFilters
  years: number[]
  benefitLabel?: string | null
  actionOptions: ReconcileActionOption[]
  filtersStale?: boolean
  writeBlockedReason?: string | null
  onReload?: () => Promise<void>
  onCancel: () => void
}
type RowDraft = { premium: string; adjustment: string; action: string | null }
const emptyAdd = { year: '', month: '', planId: '', plan: '', premium: '' }
const addColumns = ['Year', 'Month', 'Benefit Type', 'Client ID', 'Employee ID', 'Plan', 'Plan Type', 'Premium Amount']
const moneyInput = /^[+-]?\d{1,17}(?:\.\d{1,2})?$/
const months = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1),
  label: new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, index, 1))),
}))
const monthValues = months.map(({ value }) => value)
const monthLabels = Object.fromEntries(months.map(({ value, label }) => [value, label]))

export function EmployeeBenefitsResults({ results, Select, filters, years, benefitLabel, actionOptions, filtersStale = false, writeBlockedReason, onReload, onCancel }: ResultsProps) {
  const [edits, setEdits] = useState<Record<number, RowDraft>>({})
  const [add, setAdd] = useState<(typeof emptyAdd)[] | null>(null)
  const [plans, setPlans] = useState<ReconcilePlan[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const pending = useRef(false)
  const loadingPlans = useRef<AbortController | null>(null)
  useEffect(() => () => loadingPlans.current?.abort(), [])
  const canWrite = Boolean(filters && onReload && writeBlockedReason === null && !filtersStale)
  const indexes = new Map(results.columns.map((column, index) => [column.toUpperCase(), index]))
  const readCell = (row: ReconcileResults['rows'][number], key: string) => row[indexes.get(key) ?? -1]
  const originalRow = (row: ReconcileResults['rows'][number]): RowDraft => ({
    premium: String(readCell(row, 'PREM_PEO_AMT') ?? ''),
    adjustment: String(readCell(row, 'ADJUST_AMT') ?? ''),
    action: readCell(row, 'ACTION_TYPE') == null ? null : String(readCell(row, 'ACTION_TYPE')),
  })
  const actionLabels = Object.fromEntries(actionOptions.map(({ value, label }) => [value, label]))
  const disabledActions = actionOptions.filter(({ enabled }) => !enabled).map(({ value }) => value)
  const totals = new Map<string, bigint>()
  const rows = results.rows.map((row) => resultColumns.map(({ key, fallback, amount }) => {
    const value = row[indexes.get(key) ?? -1]
    if (amount) {
      const cents = toCents(value)
      if (cents === null) return ''
      totals.set(key, (totals.get(key) ?? 0n) + cents)
      return formatCents(cents)
    }
    if (value != null && String(value).trim()) return String(value)
    const fallbackValue = fallback ? row[indexes.get(fallback) ?? -1] : null
    return fallbackValue == null || (key === 'BEN_MONTH' && Number(fallbackValue) === 0) ? '' : String(fallbackValue)
  }))
  const firstAmount = resultColumns.findIndex(({ amount }) => amount)
  const hasEdits = Object.keys(edits).length > 0
  const hasResults = rows.length > 0
  const showAddGrid = add !== null && !hasResults
  // Query 9 always includes next year, even when local payroll history is sparse.
  const addYears = years.map(String)
  const planLabels = Object.fromEntries(plans.map(({ planId, label }) => [
    planId, plans.some((other) => other.planId !== planId && other.label === label) ? `${label} · ${planId}` : label,
  ]))
  const planChoices = plans.map((plan, index) => ({ ...plan, value: String(index) }))

  function editAddition(index: number, fields: Partial<typeof emptyAdd>) {
    setAdd((current) => current?.map((row, position) => position === index ? { ...row, ...fields } : row) ?? null)
    if (plans.length) setError('')
  }

  function editRow<Key extends keyof RowDraft>(id: number, original: RowDraft, key: Key, value: RowDraft[Key]) {
    setEdits((current) => {
      const next = { ...current }
      const draft = { ...(current[id] ?? original), [key]: value }
      if (draft.premium === original.premium && draft.adjustment === original.adjustment && draft.action === original.action) delete next[id]
      else next[id] = draft
      return next
    })
    setNotice('')
    setError('')
  }

  function discard() {
    setEdits({})
    setAdd(null)
    setError('')
    setNotice('')
  }

  async function openAdd() {
    if (!canWrite || !filters || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    setPlans([])
    setAdd(hasResults
      ? [{ ...emptyAdd, year: String(filters.year) }]
      : Array.from({ length: 5 }, () => ({ ...emptyAdd })))
    const controller = new AbortController()
    loadingPlans.current = controller
    try {
      const available = await loadReconciliationPlans(filters, controller.signal)
      if (!available.length) {
        setError('No benefit plans are available for this client and benefit type.')
        return
      }
      setPlans(available)
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Unable to load client benefit plans.')
    } finally {
      loadingPlans.current = null
      pending.current = false
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  async function save() {
    if (!canWrite || !filters || !onReload || pending.current) return
    const updates: ReconcileEdit[] = []
    const editedIds = new Set<number>()
    for (const row of results.rows) {
      const id = Number(readCell(row, 'ID'))
      const draft = edits[id]
      if (!draft || editedIds.has(id)) continue
      editedIds.add(id)
      if ([draft.premium, draft.adjustment].some((value) => value.trim() !== '' && !moneyInput.test(value.trim()))) {
        setError('Enter valid amounts with no more than two decimal places.')
        return
      }
      const original = originalRow(row)
      updates.push({
        id, premium: draft.premium.trim() || null, adjustment: draft.adjustment.trim() || null,
        originalPremium: original.premium || null, originalAdjustment: original.adjustment || null,
        ...(draft.action !== null && draft.action !== original.action
          ? { action: draft.action, originalAction: original.action }
          : {}),
      })
    }
    const additions: ReconcileAdd[] = []
    if (add) {
      for (const [index, row] of add.entries()) {
        if (!Object.values(row).some(Boolean)) continue
        const plan = row.plan ? plans[Number(row.plan)] : undefined
        if (!row.year || !row.month || !plan || !moneyInput.test(row.premium.trim())) {
          setError(`Row ${index + 1}: Select a year, month, plan, and plan type, and enter a valid premium amount.`)
          return
        }
        const { planId, payeeId, planType } = plan
        additions.push({ year: Number(row.year), month: Number(row.month), plan: { planId, payeeId, planType }, premium: row.premium.trim() })
      }
      if (!additions.length) {
        setError('Enter at least one benefit row.')
        return
      }
    }
    if (!add && !updates.length) return

    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (add) {
        await addReconciliationRows(filters, additions)
      } else {
        await saveReconciliationRows(filters, updates)
      }
      discard()
      setNeedsRefresh(true)
      try {
        await onReload()
        setNeedsRefresh(false)
        const message = add ? (additions.length === 1 ? 'Benefit row added.' : 'Benefit rows added.') : 'Benefit rows saved.'
        setNotice(additions.some(({ year }) => year !== filters.year) ? `${message} Search the corresponding year to view the new rows.` : message)
      } catch {
        setError('Changes were saved, but the results could not be refreshed. Search again to see the latest rows.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save the benefit rows.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <section className="dashboard-card reconcile-results-card" aria-labelledby="reconcile-results-title">
    <div className="card-heading">
      <h2 id="reconcile-results-title">{showAddGrid ? 'Add Employee Benefits' : 'Employee Benefits'}</h2>
      <div className="reconcile-results-actions">
        {(hasResults || add) && <button type="button" className="button button-primary"
          disabled={!canWrite || busy || needsRefresh || (add ? !plans.length : !hasEdits)} onClick={() => void save()}>Save</button>}
        {(hasResults || canWrite) && !showAddGrid && <button type="button" className="button button-light"
          disabled={!canWrite || busy || needsRefresh || hasEdits || !!add} onClick={() => void openAdd()}>Add</button>}
        <button type="button" className="button button-light" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
    {error && <p className="dashboard-action-message" role="alert">{error}</p>}
    {notice && <p className="dashboard-action-message" role="status">{notice}</p>}
    {filtersStale && filters && <p className="reconcile-empty-results" role="status">
      These results are for client {filters.clientId}, employee {filters.employeeId}, {filters.year}, {benefitLabel || filters.benefitType}. Search again to use the current filters.
    </p>}
    {writeBlockedReason && <p className="reconcile-empty-results">{writeBlockedReason}</p>}
    {add && hasResults && <fieldset className="control-fieldset reconcile-add-form" aria-labelledby="reconcile-add-row-title" disabled={busy || filtersStale}>
      <div className="general-form-content reconcile-single-add">
        <div className="general-section-heading"><h3 id="reconcile-add-row-title">Add benefit row</h3></div>
        <div className="general-fields reconcile-single-add-fields">
          <div className="general-field">
            <span>Month</span>
            <Select ariaLabel="Month" placeholder="Select Month" options={monthValues} optionLabels={monthLabels}
              value={add[0].month} onValueChange={(month) => editAddition(0, { month })} />
          </div>
          <div className="general-field">
            <span>Benefit Plan</span>
            <Select ariaLabel="Benefit Plan" placeholder="Select Benefit Plan" options={planChoices.map(({ value }) => value)}
              optionLabels={Object.fromEntries(planChoices.map(({ value, label, planId, planType, payeeId }) => [
                value, [label, planId, planType, payeeId].filter(Boolean).join(' · '),
              ]))}
              value={add[0].plan} onValueChange={(plan) => editAddition(0, { plan })} />
          </div>
          <label className="general-field">Premium Amount
            <input inputMode="decimal" value={add[0].premium} onChange={(event) => editAddition(0, { premium: event.target.value })} />
          </label>
        </div>
      </div>
    </fieldset>}
    {add && !hasResults && filters ? <fieldset className="control-fieldset reconcile-add-form" aria-labelledby="reconcile-results-title" disabled={busy || filtersStale}>
      <TableViewport className="jobs-table-wrap" role="region" aria-label="New employee benefit rows" tabIndex={0}>
        <table className="jobs-table reconcile-add-table">
          <thead><tr>{addColumns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
          <tbody>{add.map((row, index) => {
            const types = planChoices.filter(({ planId }) => planId === row.planId)
            return <tr key={index}>
              <td><Select ariaLabel={`Year for new row ${index + 1}`} clearLabel="Select Year" options={addYears}
                value={row.year} onValueChange={(year) => editAddition(index, { year })} /></td>
              <td><Select ariaLabel={`Month for new row ${index + 1}`} clearLabel="Select Month" options={monthValues} optionLabels={monthLabels}
                value={row.month} onValueChange={(month) => editAddition(index, { month })} /></td>
              <td>{benefitLabel || filters.benefitType}</td>
              <td>{filters.clientId}</td>
              <td>{filters.employeeId}</td>
              <td><Select ariaLabel={`Plan for new row ${index + 1}`} clearLabel="Select Benefit Plan" options={Object.keys(planLabels)}
                optionLabels={planLabels} value={row.planId} onValueChange={(planId) => {
                  const availableTypes = planChoices.filter((option) => option.planId === planId)
                  editAddition(index, { planId, plan: availableTypes.length === 1 ? availableTypes[0].value : '' })
                }} /></td>
              <td>{types.length
                ? <Select ariaLabel={`Plan Type for new row ${index + 1}`} clearLabel="Select Benefit Plan Type Code" options={types.map(({ value }) => value)}
                    optionLabels={Object.fromEntries(types.map(({ value, planType, payeeId }) => [
                      value, types.length > 1 && payeeId ? `${planType || 'Not specified'} · ${payeeId}` : planType || 'Not specified',
                    ]))}
                    value={row.plan} onValueChange={(plan) => editAddition(index, { plan })} />
                : <button type="button" className="searchable-select-trigger"
                    aria-label={`Plan Type for new row ${index + 1}`} disabled>
                    <span className="placeholder">Select an Option</span>
                    <span className="select-chevron" aria-hidden="true">⌄</span>
                  </button>}</td>
              <td><input aria-label={`Premium Amount for new row ${index + 1}`} className="reconcile-amount-input" inputMode="decimal"
                value={row.premium} onChange={(event) => editAddition(index, { premium: event.target.value })} /></td>
            </tr>
          })}</tbody>
        </table>
      </TableViewport>
      <div className="reconcile-add-actions">
        <button type="button" className="button button-light" disabled={add.length >= 100}
          onClick={() => setAdd((current) => current && [...current, { ...emptyAdd }])}>Add Row</button>
      </div>
    </fieldset> : <TableViewport className="jobs-table-wrap" role="region" aria-label="Employee benefits table" tabIndex={0}>
      <table className="jobs-table reconcile-results-table">
        <thead><tr>
          {resultColumns.map(({ key, label, amount }) => <th scope="col" key={key} className={amount ? 'table-quantity' : undefined}>{label}</th>)}
          <th scope="col">Actions</th>
        </tr></thead>
        <tbody>{!hasResults && <tr><td colSpan={resultColumns.length + 1}>No matching reconciliation records.</td></tr>}{rows.map((row, index) => {
          const source = results.rows[index]
          const id = Number(readCell(source, 'ID'))
          const original = originalRow(source)
          const draft = edits[id] ?? original
          const editable = canWrite && Number.isSafeInteger(id) && id > 0
          return <tr key={index}>
            {resultColumns.map(({ key, label, amount }, column) => {
              const editKey = key === 'PREM_PEO_AMT' ? 'premium' : key === 'ADJUST_AMT' ? 'adjustment' : undefined
              return <td key={key} className={amount ? 'table-quantity' : undefined}>
                {editable && editKey
                  ? <input aria-label={`${label} for benefit row ${index + 1}`} className="reconcile-amount-input"
                    inputMode="decimal" value={draft[editKey]} disabled={busy || !!add || needsRefresh}
                    onChange={(event) => editRow(id, original, editKey, event.target.value)} />
                  : row[column]}
              </td>
            })}
            <td>{editable && !busy && !add && !needsRefresh && actionOptions.length
              ? <Select options={actionOptions.map(({ value }) => value)} optionLabels={actionLabels}
                disabledOptions={disabledActions} value={draft.action ?? ''} placeholder={actionOptions[0].label}
                ariaLabel={`Action for benefit row ${index + 1}`}
                onValueChange={(value) => editRow(id, original, 'action', value)} />
              : (draft.action && (actionLabels[draft.action] ?? draft.action)) || '—'}
            </td>
          </tr>
        })}</tbody>
        <tfoot><tr>
          <th scope="row" colSpan={firstAmount}>Total</th>
          {resultColumns.slice(firstAmount).map(({ key }) => {
            const cents = totals.get(key)
            return <td key={key} className="table-quantity">{!hasResults ? '0.00' : cents === undefined ? '' : formatCents(cents)}</td>
          })}
          <td />
        </tr></tfoot>
      </table>
    </TableViewport>}
  </section>
}

export function BenefitsReconcile({ Select }: Controls) {
  const [options, setOptions] = useState<ReconcileOptions | null>(null)
  const [optionsError, setOptionsError] = useState('')
  const [optionsAttempt, setOptionsAttempt] = useState(0)
  const [clientIdValue, setClientIdValue] = useState('')
  const [employeeIdValue, setEmployeeIdValue] = useState('')
  const [year, setYear] = useState('')
  const [benefitType, setBenefitType] = useState('')
  const [results, setResults] = useState<{ data: ReconcileResults; filters: ReconcileFilters } | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const searchForm = useRef<HTMLFormElement>(null)
  const clientIdInput = useRef<HTMLInputElement>(null)
  const pendingSearch = useRef<AbortController | null>(null)
  const applied = results?.filters
  const filtersStale = !!applied && (applied.clientId !== clientIdValue.trim() || applied.employeeId !== employeeIdValue.trim() ||
    String(applied.year) !== year || applied.benefitType !== benefitType)

  useEffect(() => {
    const controller = new AbortController()
    loadReconcileOptions(controller.signal).then((data) => {
      if (!controller.signal.aborted) setOptions(data)
    }).catch(() => {
      if (!controller.signal.aborted) setOptionsError('Unable to load search options.')
    })
    return () => controller.abort()
  }, [optionsAttempt])
  useEffect(() => () => pendingSearch.current?.abort(), [])

  async function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pendingSearch.current || !options || !year || !benefitType) return
    const fields = new FormData(event.currentTarget)
    const clientId = String(fields.get('clientId') ?? '').trim()
    const employeeId = String(fields.get('employeeId') ?? '').trim()
    setResults(null)
    if (!employeeId) {
      setSearchError('Enter an Employee ID.')
      return
    }
    const controller = new AbortController()
    pendingSearch.current = controller
    setSearchError('')
    setSearching(true)
    try {
      const filters = { clientId, employeeId, year: Number(year), benefitType }
      const data = await searchReconciliation(filters, controller.signal)
      if (!controller.signal.aborted) setResults({ data, filters })
    } catch {
      if (!controller.signal.aborted) setSearchError('Unable to search Benefits Reconciliation records. Please try again.')
    } finally {
      pendingSearch.current = null
      if (!controller.signal.aborted) setSearching(false)
    }
  }

  async function reloadResults(filters: ReconcileFilters) {
    const controller = new AbortController()
    const data = await searchReconciliation(filters, controller.signal)
    setResults((current) => current?.filters === filters ? { data, filters } : current)
  }

  function resetSearch() {
    searchForm.current?.reset()
    setClientIdValue('')
    setEmployeeIdValue('')
    setYear('')
    setBenefitType('')
    setSearchError('')
    setResults(null)
    clientIdInput.current?.focus()
  }

  return <>
  <section className="wizard-card reconcile-search-card" aria-labelledby="reconcile-search-title">
    <div className="card-heading"><h2 id="reconcile-search-title">Search</h2></div>
    <form ref={searchForm} className="general-form-content reconcile-search-form" onSubmit={submitSearch}>
      <div className="general-fields reconcile-search-fields">
        <label className="general-field">Client ID<input ref={clientIdInput} name="clientId" placeholder="Client ID" inputMode="numeric" pattern="[0-9]+" maxLength={19} required
          value={clientIdValue} onChange={(event) => setClientIdValue(event.target.value)} /></label>
        <label className="general-field">Employee ID<input name="employeeId" placeholder="Employee ID" maxLength={255} required
          value={employeeIdValue} onChange={(event) => setEmployeeIdValue(event.target.value)} /></label>
        <div className="general-field">
          <span>Year</span>
          <Select ariaLabel="Year" placeholder="Select Year" options={options?.years.map(String) ?? []}
            value={year} onValueChange={setYear} optionsLoading={!options && !optionsError} optionsError={optionsError} />
        </div>
        <div className="general-field">
          <span>Benefit Type</span>
          <Select ariaLabel="Benefit Type" clearLabel="Select Benefit Type" options={options?.benefitTypes.map(({ value }) => value) ?? []}
            optionLabels={Object.fromEntries(options?.benefitTypes.map(({ value, label }) => [value, label || value]) ?? [])}
            value={benefitType} onValueChange={setBenefitType} optionsLoading={!options && !optionsError} optionsError={optionsError} />
        </div>
        <button type="submit" className="button button-primary reconcile-search-button" disabled={!options || !year || !benefitType || searching}>
          <span className="button-icon"><Search aria-hidden="true" /></span>{searching ? 'Searching…' : 'Search'}
        </button>
      </div>
      {!options && !optionsError && <p className="general-field-help" role="status">Loading search options…</p>}
      {optionsError && <p className="general-field-help" role="alert">{optionsError}{' '}
        <button type="button" className="button button-light" onClick={() => { setOptionsError(''); setOptionsAttempt((attempt) => attempt + 1) }}>Retry</button>
      </p>}
      {searchError && <p className="field-error" role="alert">{searchError}</p>}
    </form>
  </section>
  {searching && <p className="general-field-help" role="status">Searching for matching records…</p>}
  {results && <EmployeeBenefitsResults results={results.data} filters={results.filters} Select={Select}
    years={options?.years ?? []} benefitLabel={options?.benefitTypes.find(({ value }) => value === results.filters.benefitType)?.label}
    actionOptions={options?.actions ?? []} filtersStale={filtersStale} writeBlockedReason={options?.writeBlockedReason}
    onReload={() => reloadResults(results.filters)} onCancel={resetSearch} />}
  </>
}
