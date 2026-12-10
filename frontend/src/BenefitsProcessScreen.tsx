import { type FormEvent, useEffect, useRef, useState } from 'react'
import type { SearchableSelect } from './App'
import {
  loadCarryForwardOptions, loadPremiumOptions, loadPremiumPlanTypes, submitCarryForward, submitPremiumLoad,
  type BenefitOption, type CarryForwardOptions, type PremiumLoadOptions,
} from './benefitsReconcileApi'

type Props = {
  premium: boolean
  Select: typeof SearchableSelect
}

const optionLabels = (options: BenefitOption[]) =>
  Object.fromEntries(options.map(({ value, label }) => [value, label || value]))

const validThreshold = /^(?:[0-9]{1,17}(?:\.[0-9]{1,2})?|\.[0-9]{1,2})$/

export function premiumLoadMessage(affectedRows: number | null | undefined) {
  if (affectedRows === 0) return 'No premium rows were added for the selected period and plan type.'
  if (affectedRows === 1) return 'Premium Load added 1 row.'
  if (affectedRows != null) return `Premium Load added ${affectedRows} rows.`
  return 'Premium Load finished. Check Benefits Reconciliation to verify any changes.'
}

export function BenefitsProcessScreen({ premium, Select }: Props) {
  const [options, setOptions] = useState<CarryForwardOptions | PremiumLoadOptions | null>(null)
  const [optionsError, setOptionsError] = useState('')
  const [optionsAttempt, setOptionsAttempt] = useState(0)
  const [year, setYear] = useState('')
  const [month, setMonth] = useState('')
  const [plan, setPlan] = useState('')
  const [threshold, setThreshold] = useState('')
  const [override, setOverride] = useState(false)
  const [planTypes, setPlanTypes] = useState<BenefitOption[] | null>(null)
  const [planError, setPlanError] = useState('')
  const [planAttempt, setPlanAttempt] = useState(0)
  const [processing, setProcessing] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [success, setSuccess] = useState('')
  const submitting = useRef(false)

  const title = premium ? 'Premium Load' : 'Process Carry Forward'
  const planLabel = premium ? 'Plan Type' : 'Plan Category'
  const readyForPlans = premium && Boolean(year && month)
  const months = options && 'months' in options ? options.months : []
  const planOptions = premium ? planTypes ?? [] : options && 'benefitTypes' in options ? options.benefitTypes : []
  const loadingOptions = !options && !optionsError
  const loadingPlans = readyForPlans && !planTypes && !planError
  const writeBlockedReason = options?.writeBlockedReason
  const normalizedThreshold = threshold.replace(/^[ \t]+|[ \t]+$/g, '')
  const thresholdValid = threshold.length <= 20 && validThreshold.test(normalizedThreshold) && !/[\r\n]/.test(threshold)
  const canSubmit = writeBlockedReason === null && !!year && planOptions.some(({ value }) => value === plan) &&
    (premium ? !!month && !loadingPlans : thresholdValid)

  useEffect(() => {
    const controller = new AbortController()
    const loadOptions = premium ? loadPremiumOptions : loadCarryForwardOptions
    loadOptions(controller.signal).then((data) => {
      if (!controller.signal.aborted) setOptions(data)
    }).catch(() => {
      if (!controller.signal.aborted) setOptionsError('Unable to load form options.')
    })
    return () => controller.abort()
  }, [premium, optionsAttempt])

  useEffect(() => {
    if (!readyForPlans) return
    const controller = new AbortController()
    loadPremiumPlanTypes(year, month, override, controller.signal).then((data) => {
      if (!controller.signal.aborted) setPlanTypes(data)
    }).catch(() => {
      if (!controller.signal.aborted) setPlanError('Unable to load plan types.')
    })
    return () => controller.abort()
  }, [readyForPlans, year, month, override, planAttempt])

  function resetPlanLookup() {
    setPlan('')
    setPlanTypes(null)
    setPlanError('')
  }

  function clearForm() {
    setYear('')
    setMonth('')
    setThreshold('')
    setOverride(false)
    resetPlanLookup()
    setSubmitError('')
    setSuccess('')
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSubmit || submitting.current) return
    submitting.current = true
    setProcessing(true)
    setSubmitError('')
    setSuccess('')
    try {
      if (premium) {
        const result = await submitPremiumLoad({ year: Number(year), month: Number(month), planType: plan, overrideData: override })
        setSuccess(premiumLoadMessage(result.affectedRows))
        resetPlanLookup()
        setPlanAttempt((attempt) => attempt + 1)
      } else {
        await submitCarryForward({ year: Number(year), planCategory: plan, thresholdAmount: normalizedThreshold })
        setSuccess('Process Carry Forward completed.')
      }
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : `${title} did not confirm completion.`)
    } finally {
      submitting.current = false
      setProcessing(false)
    }
  }

  return <section className="wizard-card benefits-process-card" aria-label={title}>
    <form onSubmit={submitForm} aria-busy={processing}>
      <fieldset className="control-fieldset" disabled={processing}>
        <div className="general-form-content benefits-process-fields">
        <div className="general-field">
          <span>Year <span aria-hidden="true">*</span></span>
          <Select ariaLabel="Year (required)" placeholder="Select Year" options={options?.years.map(String) ?? []}
            value={year} optionsLoading={loadingOptions} optionsError={optionsError} onValueChange={(value) => {
              if (premium && value !== year) resetPlanLookup()
              setYear(value)
            }} />
        </div>
        {premium && <div className="general-field">
          <span>Month <span aria-hidden="true">*</span></span>
          <Select ariaLabel="Month (required)" placeholder="Select Month" options={months.map(({ value }) => value)}
            optionLabels={optionLabels(months)} value={month} optionsLoading={loadingOptions} optionsError={optionsError}
            onValueChange={(value) => { if (value !== month) resetPlanLookup(); setMonth(value) }} />
        </div>}
        <div className="general-field">
          <span>{planLabel} <span aria-hidden="true">*</span></span>
          <Select ariaLabel={`${planLabel} (required)`} placeholder={`Select ${planLabel}`}
            options={planOptions.map(({ value }) => value)} optionLabels={optionLabels(planOptions)}
            value={plan} onValueChange={setPlan} optionsLoading={premium ? loadingPlans : loadingOptions}
            optionsError={premium && !readyForPlans ? 'Select a year and month first.' : planError || optionsError} />
        </div>
        {premium ? <label className="general-option">
          <input type="checkbox" checked={override} onChange={(event) => {
            resetPlanLookup()
            setOverride(event.target.checked)
          }} /> Override Data
        </label> : <label className="general-field">
          <span id="carry-threshold-label">Threshold Amount <span aria-hidden="true">*</span></span>
          <input name="thresholdAmount" inputMode="decimal" maxLength={20} required value={threshold}
            aria-labelledby="carry-threshold-label"
            aria-invalid={!!threshold && !thresholdValid}
            aria-describedby={threshold && !thresholdValid ? 'carry-threshold-help carry-threshold-error' : 'carry-threshold-help'}
            onChange={(event) => setThreshold(event.target.value)} />
          <span id="carry-threshold-help" className="general-field-help">The current Carry Forward procedure ignores this amount.</span>
          {threshold && !thresholdValid && <span id="carry-threshold-error" className="field-error">Enter a nonnegative threshold amount with up to two decimal places.</span>}
        </label>}
        {loadingOptions && <p className="general-field-help" role="status">Loading form options…</p>}
        {optionsError && <p className="field-error" role="alert">{optionsError}{' '}
          <button type="button" className="button button-light"
            onClick={() => { setOptionsError(''); setOptionsAttempt((attempt) => attempt + 1) }}>Retry</button>
        </p>}
        {loadingPlans && <p className="general-field-help" role="status">Loading plan types…</p>}
        {planError && <p className="field-error" role="alert">{planError}{' '}
          <button type="button" className="button button-light"
            onClick={() => { setPlanError(''); setPlanAttempt((attempt) => attempt + 1) }}>Retry</button>
        </p>}
        {writeBlockedReason && <p id="benefits-process-help" className="general-field-help">{writeBlockedReason}</p>}
        </div>
      </fieldset>
      {processing && <p className="dashboard-action-message" role="status">{premium ? 'Loading premiums…' : 'Processing carry forward…'}</p>}
      {submitError && <p className="dashboard-action-message" role="alert">{submitError}</p>}
      {success && <p className="save-confirmation" role="status">{success}</p>}
      <div className="step-footer benefits-process-actions">
        <button type="submit" className="button button-primary" disabled={!canSubmit || processing}
          aria-describedby={writeBlockedReason ? 'benefits-process-help' : undefined}>
          {processing ? (premium ? 'Loading…' : 'Submitting…') : (premium ? 'Load' : 'Submit')}
        </button>
        <button type="button" className="button button-light" onClick={clearForm} disabled={processing}>Clear</button>
      </div>
    </form>
  </section>
}
