import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import type { SearchableSelect } from './App'
import { loadReconcileOptions, searchReconciliation, type ReconcileOptions, type ReconcileResults } from './benefitsReconcileApi'

type Controls = { Select: typeof SearchableSelect }
const columnLabels: Record<string, string> = {
  ID: 'ID', CLIENT_ID: 'Client ID', EE_ID: 'Employee ID', EE_SORT_NAME: 'Employee Name',
  BEN_YEAR: 'Year', BENMONTH: 'Month Number', BEN_MONTH: 'Month', INSURANCE_CLASS_ID: 'Benefit Type',
  BEN_PLAN_ID: 'Plan ID', BEN_PLAN_DESC: 'Plan Description', PAYEE_ID: 'Payee ID',
  BEN_PLAN_TYPE_CODE: 'Plan Type Code', PREM_PEO_AMT: 'Premium', EE_CNTB_AMT: 'Employee Contribution',
  ER_CNTB_AMT: 'Employer Contribution', ACTION_TYPE: 'Action', ADJUST_AMT: 'Adjustment', NET_AMT: 'Net Amount',
}
const quantityColumns = new Set([
  'BEN_YEAR', 'BENMONTH', 'PREM_PEO_AMT', 'EE_CNTB_AMT', 'ER_CNTB_AMT', 'ADJUST_AMT', 'NET_AMT',
])

export function BenefitsReconcile({ Select }: Controls) {
  const [options, setOptions] = useState<ReconcileOptions | null>(null)
  const [optionsError, setOptionsError] = useState('')
  const [optionsAttempt, setOptionsAttempt] = useState(0)
  const [year, setYear] = useState('')
  const [benefitType, setBenefitType] = useState('')
  const [results, setResults] = useState<ReconcileResults | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const pendingSearch = useRef<AbortController | null>(null)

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
      const data = await searchReconciliation({ clientId, employeeId, year: Number(year), benefitType }, controller.signal)
      if (!controller.signal.aborted) setResults(data)
    } catch {
      if (!controller.signal.aborted) setSearchError('Unable to search Benefits Reconciliation records. Please try again.')
    } finally {
      pendingSearch.current = null
      if (!controller.signal.aborted) setSearching(false)
    }
  }

  const quantityClasses = results?.columns.map((column) =>
    quantityColumns.has(column.toUpperCase()) ? 'table-quantity' : undefined)

  return <>
  <section className="wizard-card reconcile-search-card" aria-labelledby="reconcile-search-title">
    <div className="card-heading"><h2 id="reconcile-search-title">Search</h2></div>
    <form className="general-form-content reconcile-search-form" onSubmit={submitSearch}>
      <div className="general-fields reconcile-search-fields">
        <label className="general-field">Client ID<input name="clientId" placeholder="Client ID" inputMode="numeric" pattern="[0-9]+" maxLength={19} required /></label>
        <label className="general-field">Employee ID<input name="employeeId" placeholder="Employee ID" maxLength={255} required /></label>
        <div className="general-field">
          <span>Year</span>
          <Select ariaLabel="Year" placeholder="Select Year" options={options?.years.map(String) ?? []}
            value={year} onValueChange={setYear} optionsLoading={!options && !optionsError} optionsError={optionsError} />
        </div>
        <div className="general-field">
          <span>Benefit Type</span>
          <Select ariaLabel="Benefit Type" placeholder="Select Benefit Type" options={options?.benefitTypes.map(({ value }) => value) ?? []}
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
  {results && <section className="dashboard-card reconcile-results-card" aria-labelledby="reconcile-results-title">
    <div className="card-heading"><h2 id="reconcile-results-title">Search Results</h2></div>
    {results.rows.length ? <div className="jobs-table-wrap" role="region" aria-label="Reconciliation results table" tabIndex={0}>
      <table className="jobs-table reconcile-results-table">
        <thead><tr>{results.columns.map((column, index) => <th scope="col" key={index} className={quantityClasses?.[index]}>{columnLabels[column.toUpperCase()] ?? column}</th>)}</tr></thead>
        <tbody>{results.rows.map((row, index) => <tr key={index}>{row.map((value, column) => <td key={column} className={quantityClasses?.[column]}>{value === null ? '' : String(value)}</td>)}</tr>)}</tbody>
      </table>
    </div> : <p className="reconcile-empty-results" role="status">No matching reconciliation records.</p>}
  </section>}
  </>
}
