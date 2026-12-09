import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { ChangeEvent, FormEvent, Fragment, KeyboardEvent as ReactKeyboardEvent, ReactNode, createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronRight, Layers, Plus, Settings, Trash2, X } from 'lucide-react'
import { writeFile } from 'xlsx'
import { payrollMappingWorkbook } from './payrollBuilder'
import { ProcessValidator } from './ProcessValidatorScreen'
import { BenefitsReconcile } from './BenefitsReconcile'
import { BenefitsProcessScreen } from './BenefitsProcessScreen'
import { FileUploadCard } from './FileUploadCard'
import { Nys45Form } from './Nys45Form'
import { SwipeClockCrosswalk } from './SwipeClockCrosswalk'
import { AppShell } from './AppShell'
import { RouteRedirect } from './routing'
import { selectMenuLayout } from './selectLayout'
import { TableViewport } from './TableViewport'
import { navigation, navigationLabel, paths as menuPaths, retirementAddPaths, retirementEditPaths, type BuilderScreen as Screen } from './navigation'
import {
  configuredFileFormat, conditionValueError, createJobListRequestGuard, displayJobStatus, displayScheduledJobStatus, displayRunTime, emailAddresses, generalFieldErrors, manualRunDateHelp,
  excelDownloadFileName, isExcelFile, mappingColumnType, pasteEmailText, readExcelMappings, reportEmailMessage, reportMimeType, reportWorkbook,
  mergeSavedJob, mappingDatasets, mappingLengthLimits, normalizeDatasetSequences, nextMappingPosition, normalizeSortingPriorities, sortingPriorityError, validEmail, validIsoDate, validWholeNumber,
  type ConditionValueType, type ReportEmailDelivery, type SortingPriorityRow,
} from './retirementBuilder'

type ReportSource = 'csv' | 'companyPayroll'
type BuilderKind = 'retirement-builder' | 'payroll-builder'
type WageMapping = { clientId: number; wageColumn: string; payCode: string; searchWord: string }
const BuilderContext = createContext<{ kind: BuilderKind; api: string; title: string }>({ kind: 'retirement-builder', api: '/api/v1/retirement-builder', title: 'Retirement Builder' })
type MappingRow = { dataSetNo?: number; colSeqNo?: number; id: number; field: string; startPosition: string; length: string; recordType: string; defaultValue: string; mapping: string; format: string }
type ApiMappingRow = { dataSetNo?: number; colSeqNo?: number; field?: string; startPosition?: string; length?: string; recordType?: string; defaultValue?: string; mappingColumn?: string; format?: string }
type ScheduleValues = { startDate: string; buildFrequency: string; hour: string; minute: string; meridiem: string; week: string }
type SortingRow = SortingPriorityRow
type ConditionalRow = { mappingColumn: string; condition: string; value: string; valueType?: ConditionValueType | null }
type FileSettingsValues = { sortingOrder: SortingRow[]; conditionalStatements: ConditionalRow[] }
type JobsStatus = 'loading' | 'ready' | 'error'
type ApiSubscription = { client?: string; email?: string; companyId?: number | null }
type Subscription = { id: number; client: string; email: string; emailDraft?: string; companyId?: number }
type ClientOption = { id: number; label: string }
type TableFilters = Record<number, string>
type DashboardJob = { id: number; enabled: boolean; values: string[] }
type JobRunFile = { fileName: string; csv: string; excelRows?: string[][] | null }
type JobRun = JobRunFile & {
  runId: string; rowCount: number; storedRows: number; delimiter?: string; files?: JobRunFile[];
  emailDelivery?: ReportEmailDelivery | null;
}
type RetirementBuilderApiJob = { id: number; scheduledStatus?: { generation: string; delivery?: string | null }; wageMappings?: WageMapping[]; grouping?: string[]; general?: { fileName?: string; fileFormat?: string; description?: string; outputFileNameFormat?: string; enable?: boolean; storeResultsToTable?: boolean; selectedFile?: string; reportSource?: ReportSource }; schedule?: { startDate?: string | null; startDateTime?: string | null; week?: string; hour?: string; minute?: string; meridiem?: string; buildFrequency?: string }; mapping?: { includeHeader?: boolean; rows?: ApiMappingRow[] }; subscriptions?: { mergeFiles?: boolean; rows?: ApiSubscription[] }; fileSettings?: { sortingOrder?: Partial<SortingRow>[]; conditionalStatements?: Partial<ConditionalRow>[] }; jobid?: number; jobfilename?: string; jobdesc?: string; filetype?: string; isEnabled?: boolean | number; ismerge?: boolean; runday?: string; runtime?: string; ScheduleType?: string; joblastmodified?: string | null; joblastrun?: string | null; Job_Last_Status?: string | null }
type RetirementBuilderOptions = { wageColumns?: Array<{ value: string; label: string }>; groupingOptions?: Array<{ value: string; label: string }>; fileFormats: string[]; outputFileNameFormats: Array<{ label: string; value: string }>; buildFrequencies: string[]; hours: string[]; minutes: string[]; meridiems: string[]; weekDays: string[]; recordTypes: string[]; comparisonOperators: string[]; mappingColumns: string[]; payrollMappingColumns: string[]; payrollMappingColumnKeys: string[]; mappingColumnLabels: Record<string, string>; payrollCompanies: Record<string, string>; mappingColumnTypes: Record<string, string>; mappingFormatsByType: Record<string, string[]>; mappingFormatLabels: Record<string, string> }

const uploadPages = [
  { path: menuPaths.massMutualUpload, title: 'Mass Mutual Files' },
  { path: menuPaths.manualChecks, title: 'Manual Check Files' },
  { path: menuPaths.prismLoad, title: 'Prism Load' },
  { path: menuPaths.services, title: 'F941sr Load' },
  { path: menuPaths.swipeClock, title: 'Swipe Clock' },
]
const apiBaseUrl = '/api/v1'
async function fetchRetirementJobs(signal?: AbortSignal, kind: BuilderKind = 'retirement-builder'): Promise<RetirementBuilderApiJob[]> {
  const response = await fetch(`${apiBaseUrl}/${kind}/jobs`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Unable to load builder jobs')
  const jobs = await response.json() as RetirementBuilderApiJob[]
  return jobs.map(normalizeApiJob)
}
const emptyOptions: RetirementBuilderOptions = { fileFormats: [], outputFileNameFormats: [], buildFrequencies: [], hours: [], minutes: [], meridiems: [], weekDays: [], recordTypes: [], comparisonOperators: [], mappingColumns: [], payrollMappingColumns: [], payrollMappingColumnKeys: [], mappingColumnLabels: {}, payrollCompanies: {}, mappingColumnTypes: {}, mappingFormatsByType: {}, mappingFormatLabels: {} }
const OptionsContext = createContext({ values: emptyOptions, loading: true, error: '' })
const mappingLabel = (column: string, labels: Record<string, string>) =>
  Object.prototype.hasOwnProperty.call(labels, column) ? labels[column] : column
function normalizeApiJob(raw: RetirementBuilderApiJob): RetirementBuilderApiJob { const id = Number(raw.id ?? raw.jobid); const runTime = raw.runtime?.match(/^(\d{1,2}):(\d{1,2})(?:\s+(AM|PM))?$/i); const scheduleType = ({ D: 'Daily', W: 'Weekly', B: 'Bi-Weekly', M: 'Monthly', MD: 'Monthly' } as Record<string, string>)[raw.ScheduleType ?? ''] ?? raw.ScheduleType; return { ...raw, id, general: { ...raw.general, fileName: raw.general?.fileName ?? raw.jobfilename, description: raw.general?.description ?? raw.jobdesc ?? '', fileFormat: raw.general?.fileFormat ?? raw.filetype, enable: raw.general?.enable ?? (raw.isEnabled === true || raw.isEnabled === 1), storeResultsToTable: raw.general?.storeResultsToTable ?? false }, schedule: raw.schedule ?? { week: raw.runday, buildFrequency: scheduleType, hour: runTime?.[1], minute: runTime?.[2], meridiem: runTime?.[3]?.toUpperCase() }, subscriptions: raw.subscriptions ?? { mergeFiles: raw.ismerge } } }
function toDashboardJob(job: RetirementBuilderApiJob): DashboardJob {
  const { general = {}, schedule = {} } = job
  const lastRunDate = job.joblastrun?.slice(0, 10) || ''
  return {
    id: job.id,
    enabled: general.enable !== false,
    values: [
      general.fileName || `Job ${job.id}`, general.description || '', job.joblastmodified?.slice(0, 10) || '',
      lastRunDate === '1900-01-01' ? '' : lastRunDate, schedule.week || '', displayRunTime(schedule.hour, schedule.minute, schedule.meridiem),
      schedule.startDate === null ? 'Manual only' : schedule.buildFrequency || '', general.fileFormat ?? '',
      general.enable === false ? 'No' : 'Yes', displayScheduledJobStatus(job.Job_Last_Status, job.scheduledStatus),
    ],
  }
}
function parseClientId(value: string): number | null {
  const match = value.trim().match(/^(\d+)(?: - .+)?$/)
  if (!match) return null
  const id = Number(match[1])
  return Number.isSafeInteger(id) && id > 0 && id <= 2147483647 ? id : null
}
let rowSequence = 0
const nextRowId = () => (rowSequence += 1)
const placeholderFormat = 'Select Format'
function toMappingRow(row: ApiMappingRow & { mapping?: string }): MappingRow { const format = row.format === placeholderFormat ? '' : row.format ?? ''; const mapping = row.mapping ?? row.mappingColumn ?? ''; return { dataSetNo: row.dataSetNo, colSeqNo: row.colSeqNo, id: nextRowId(), field: row.field ?? '', startPosition: row.startPosition ?? '', length: row.length ?? '', recordType: row.recordType ?? '', defaultValue: row.defaultValue ?? '', mapping, format } }
function normalizeMappingRows(rows: ApiMappingRow[] = []): MappingRow[] { return rows.map((row) => toMappingRow(row)) }
const newSubscription = (): Subscription => ({ id: nextRowId(), client: '', email: '' })
const toSubscription = (row: ApiSubscription): Subscription => ({ id: nextRowId(), client: row.client ?? '', email: row.email ?? '', companyId: row.companyId ?? undefined })
const scheduleDefaults: Omit<ScheduleValues, 'startDate'> = {
  buildFrequency: 'Weekly', hour: '4', minute: '00', meridiem: 'AM', week: 'Thursday',
}
const emptySchedule: ScheduleValues = { startDate: '', buildFrequency: '', hour: '', minute: '', meridiem: '', week: '' }
const emptyFileSettings: FileSettingsValues = { sortingOrder: [], conditionalStatements: [] }
const defaultNewReportSource: ReportSource = 'companyPayroll'

function screenFromPath(path: string): Screen { if (path === '/retirement-builder') return 'dashboard'; if (path === '/jobs/new' || path === '/jobs/edit/general') return 'general'; if (path === '/jobs/new/schedule' || path === '/jobs/edit/schedule') return 'schedule'; if (path === '/jobs/new/mapping' || path === '/jobs/edit/mapping') return 'mapping'; if (path === '/jobs/new/wage-mappings' || path === '/jobs/edit/wage-mappings') return 'wage-mappings'; if (path === '/jobs/new/subscriptions' || path === '/jobs/edit/subscriptions') return 'subscriptions'; return 'placeholder' }

export function SearchableSelect({
  options, optionLabels, disabledOptions = [], defaultValue = '', value: controlledValue, onValueChange, ariaLabel, errorId,
  clearLabel, allowCustom = false, includeSavedOption = true, canAddCustom, searchPlaceholder, optionsLoading, optionsError, placeholder = placeholderFormat,
}: {
  options: string[]
  optionLabels?: Record<string, string>
  disabledOptions?: string[]
  defaultValue?: string
  value?: string
  onValueChange?: (value: string) => void
  ariaLabel: string
  errorId?: string
  clearLabel?: string
  allowCustom?: boolean
  placeholder?: string
  canAddCustom?: (value: string) => boolean
  searchPlaceholder?: string
  includeSavedOption?: boolean
  optionsLoading?: boolean
  optionsError?: string
}) {
  const root = useRef<HTMLSpanElement>(null); const menu = useRef<HTMLDivElement>(null); const trigger = useRef<HTMLButtonElement>(null); const listId = useId(); const [internalValue, setInternalValue] = useState(defaultValue); const value = controlledValue ?? internalValue; const [query, setQuery] = useState(''); const [open, setOpen] = useState(false); const [activeIndex, setActiveIndex] = useState(0); const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({})
  const { values: runtimeOptions, loading: runtimeOptionsLoading, error: runtimeOptionsError } = useContext(OptionsContext)
  const apiOptions = ariaLabel === 'File format' ? runtimeOptions.fileFormats : ariaLabel === 'Build frequency' ? runtimeOptions.buildFrequencies : ariaLabel === 'Hour' ? runtimeOptions.hours : ariaLabel === 'Minute' ? runtimeOptions.minutes : ariaLabel === 'AM or PM' ? runtimeOptions.meridiems : ariaLabel === 'Week' ? runtimeOptions.weekDays : ariaLabel.endsWith('record type') ? runtimeOptions.recordTypes : options
  const effectiveOptions = [...new Set([
    ...(clearLabel ? [''] : []),
    ...(includeSavedOption && controlledValue && !apiOptions.includes(controlledValue) ? [controlledValue] : []),
    ...apiOptions,
  ])]
  const optionLabel = (option: string) => option ? optionLabels?.[option] ?? option : clearLabel ?? ''
  const search = query.trim()
  const customOption = allowCustom && search && (canAddCustom?.(search) ?? true) &&
    !effectiveOptions.some((option) => option.toLowerCase() === search.toLowerCase())
    ? search : ''
  const filteredOptions = effectiveOptions.filter((option) => optionLabel(option).toLowerCase().includes(search.toLowerCase()))
  if (customOption) filteredOptions.push(customOption)
  useEffect(() => { const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node)) { setOpen(false); setQuery('') } }; document.addEventListener('mousedown', close); return () => document.removeEventListener('mousedown', close) }, [])
  useLayoutEffect(() => {
    if (!open) return
    const viewport = window.visualViewport
    const position = () => {
      const anchor = root.current?.getBoundingClientRect()
      if (!anchor) return
      const left = viewport?.offsetLeft ?? 0
      const top = viewport?.offsetTop ?? 0
      const layout = selectMenuLayout(anchor, {
        left,
        top,
        right: left + (viewport?.width ?? window.innerWidth),
        bottom: top + (viewport?.height ?? window.innerHeight),
      })
      setMenuStyle({
        left: layout.left,
        width: layout.width,
        maxHeight: layout.maxHeight,
        top: layout.alignBottom === undefined ? layout.top : 'auto',
        bottom: layout.alignBottom === undefined ? 'auto' : window.innerHeight - layout.alignBottom,
      })
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [open])
  useEffect(() => { if (open) menu.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' }) }, [open, activeIndex])
  const closeMenu = (restoreFocus = false) => { setOpen(false); setQuery(''); if (restoreFocus) trigger.current?.focus() }
  const choose = (option: string, restoreFocus = false) => {
    if (disabledOptions.includes(option)) return
    if (controlledValue === undefined) setInternalValue(option)
    onValueChange?.(option)
    closeMenu(restoreFocus)
  }
  const openMenu = () => { setQuery(''); setActiveIndex(Math.max(0, effectiveOptions.indexOf(value))); setOpen(true) }
  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => { if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); openMenu() } }
  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeMenu(true)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      for (let step = 1; step <= filteredOptions.length; step += 1) {
        const index = (activeIndex + direction * step + filteredOptions.length) % filteredOptions.length
        if (!disabledOptions.includes(filteredOptions[index])) {
          setActiveIndex(index)
          break
        }
      }
    } else if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') {
      event.preventDefault()
      const option = filteredOptions[activeIndex]
      if (option !== undefined) choose(option, true)
    }
  }
  return <span className="searchable-select" ref={root}>
    <button type="button" ref={trigger} className="searchable-select-trigger" aria-haspopup="listbox" aria-expanded={open}
      aria-controls={open ? listId : undefined} aria-label={ariaLabel} aria-invalid={!!errorId} aria-describedby={errorId}
      onKeyDown={onTriggerKeyDown} onClick={() => { if (open) setOpen(false); else openMenu() }}>
      <span className={value ? '' : 'placeholder'}>{optionLabel(value) || placeholder}</span>
      <span className="select-chevron" aria-hidden="true">⌄</span>
    </button>
    {open && createPortal(
      <div className="searchable-select-menu" id={listId} ref={menu} style={menuStyle} role="listbox" onKeyDown={onMenuKeyDown}>
        <input autoFocus className="searchable-select-search" value={query}
          onChange={(event) => { setQuery(event.target.value); setActiveIndex(0) }}
          placeholder={searchPlaceholder ?? (allowCustom ? 'Search or enter a source column…' : 'Search…')}
          maxLength={allowCustom ? 255 : undefined} aria-label={`Search ${ariaLabel}`} aria-controls={listId}
          aria-activedescendant={filteredOptions.length ? `${listId}-${activeIndex}` : undefined} />
        {filteredOptions.length ? filteredOptions.map((option, index) =>
          <button type="button" role="option" id={`${listId}-${index}`} data-active={index === activeIndex}
            aria-selected={option === value} key={option} disabled={disabledOptions.includes(option)} onClick={() => choose(option, true)}
            className={`searchable-select-option ${option === value ? 'selected' : ''} ${index === activeIndex ? 'active' : ''}`}>
            {option && option === customOption ? `Use “${option}”` : optionLabel(option)}
          </button>
        ) : <span className="searchable-select-empty">
          {(optionsError ?? runtimeOptionsError) || ((optionsLoading ?? runtimeOptionsLoading) ? 'Loading options…' : 'No matches')}
        </span>}
      </div>, document.body)}
  </span>
}

const subscriptionEmails = (row: Subscription) => [...new Set([...emailAddresses(row.email), ...emailAddresses(row.emailDraft ?? '')])]

export function EmailTagsInput({ value, draft, onChange, ariaLabel, validate, errorId: externalErrorId }: {
  value: string
  draft: string
  onChange: (email: string, draft: string) => void
  ariaLabel: string
  validate: boolean
  errorId?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const [attempted, setAttempted] = useState(false)
  const emails = emailAddresses(value)
  const invalid = emails.some((email) => !validEmail(email))
    || ((validate || attempted) && emailAddresses(draft).some((email) => !validEmail(email)))
  const addEmails = (raw: string) => {
    const additions = emailAddresses(raw)
    setAttempted(true)
    if (additions.some((email) => !validEmail(email))) {
      onChange(value, raw)
      return
    }
    onChange([...new Set([...emails, ...additions])].join(', '), '')
  }
  const removeEmail = (email: string) => onChange(emails.filter((item) => item !== email).join(', '), draft)

  return <>
    <div className="email-tags-input" onClick={() => inputRef.current?.focus()}>
      <div className="email-tags-list">
        {emails.map((email) => <span className="email-tag" key={email}>{email}<button type="button" className="email-tag-remove" onClick={(event) => { event.stopPropagation(); removeEmail(email) }} aria-label={`Remove ${email}`}><X aria-hidden="true" /></button></span>)}
        <input
          ref={inputRef}
          value={draft}
          onChange={(event) => onChange(value, event.target.value)}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData('text')
            if (!/[,;\n]/.test(pasted)) return
            event.preventDefault()
            const { value: current, selectionStart, selectionEnd } = event.currentTarget
            addEmails(pasteEmailText(current, pasted, selectionStart, selectionEnd))
          }}
          onKeyDown={(event) => {
            if (['Enter', ',', ';'].includes(event.key)) {
              event.preventDefault()
              addEmails(draft)
            } else if (event.key === 'Backspace' && !draft && emails.length) {
              removeEmail(emails[emails.length - 1])
            }
          }}
          onBlur={() => addEmails(draft)}
          aria-label={ariaLabel}
          aria-invalid={invalid || !!externalErrorId}
          aria-describedby={[externalErrorId, invalid ? errorId : undefined].filter(Boolean).join(' ') || undefined}
          placeholder="Enter email address and press Enter"
        />
      </div>
    </div>
    {invalid && <span className="field-error" id={errorId} role="alert">Enter a valid email address.</span>}
  </>
}

const baseWizardSteps: Screen[] = ['general', 'schedule', 'mapping', 'subscriptions']
const earliestStartDate = '1753-01-01'
type Draft = { wageMappings?: WageMapping[]; grouping?: string[]; mode: 'add' | 'edit'; jobId: number | null; enable: boolean; fileName: string; fileFormat: string; description: string; outputFileNameFormat: string; storeResultsToTable: boolean; selectedFile: string; reportSource: ReportSource; schedule: ScheduleValues; storedStartDateTime?: string | null; includeHeader: boolean; mappingRows: MappingRow[]; mergeFiles: boolean; subscriptions: Subscription[]; fileSettings: FileSettingsValues }
function readDraft(mode: 'add' | 'edit', draftKey: string): Draft | null { try { const raw = sessionStorage.getItem(draftKey); if (!raw) return null; const draft = JSON.parse(raw) as Draft; if (draft.mode !== mode || (mode === 'edit' && typeof draft.jobId !== 'number')) return null; rowSequence = Math.max(rowSequence, ...draft.mappingRows.map((row) => row.id), ...draft.subscriptions.map((row) => row.id)); return draft } catch { return null } }
async function readSaveError(response: Response, fallback = 'Unable to save the job') {
  if (response.status === 404) return 'This job no longer exists. Return to the dashboard and select it again.'
  try {
    const body = await response.json() as { detail?: unknown }
    if (typeof body.detail === 'string') return body.detail
    if (Array.isArray(body.detail)) {
      const details = body.detail.map(({ loc, msg }) => {
        const field = Array.isArray(loc) ? loc.slice(1).join('.') : ''
        return typeof msg === 'string' ? [field, msg].filter(Boolean).join(' — ') : ''
      }).filter(Boolean)
      if (details.length) return details.join(' ')
    }
  } catch { /* non-JSON error body */ }
  return response.status === 422 ? 'The submitted values were rejected by the server.' : fallback
}

type CreateAttempt = { fingerprint: string; key: string }

function readCreateAttempt(createAttemptKey: string): CreateAttempt | null {
  try { return JSON.parse(sessionStorage.getItem(createAttemptKey) ?? 'null') as CreateAttempt | null }
  catch { return null }
}

export default function App({ userEmail }: { userEmail: string }) {
  const { pathname } = useLocation()
  const shell = (pageClass: string, title: string, content: ReactNode) =>
    <AppShell userEmail={userEmail} pageClass={pageClass} title={title}>{content}</AppShell>

  if (pathname === menuPaths.benefits) {
    return <RouteRedirect pathname={menuPaths.reconcile} />
  }
  if (pathname === menuPaths.reconcile) {
    return shell('benefits-reconcile', 'Benefits Reconciliation', <BenefitsReconcile Select={SearchableSelect} />)
  }
  if (pathname === menuPaths.carryForward || pathname === menuPaths.premiumLoad) {
    return shell('benefits-process', navigationLabel(pathname),
      <BenefitsProcessScreen key={pathname} premium={pathname === menuPaths.premiumLoad} Select={SearchableSelect} />)
  }
  if (pathname === menuPaths.massMutual) {
    return <RouteRedirect pathname={menuPaths.massMutualUpload} />
  }
  if (pathname === menuPaths.prism) {
    return <RouteRedirect pathname={menuPaths.manualChecks} />
  }
  const uploadPage = uploadPages.find(({ path }) => path === pathname)
  if (uploadPage) {
    const services = pathname === menuPaths.services
    const swipeClock = pathname === menuPaths.swipeClock
    return shell('utility-screen', uploadPage.title, <Fragment key={pathname}>
      <FileUploadCard fileLabel={pathname === menuPaths.massMutualUpload ? 'Response File' : 'File'}
        extraField={services ? <div className="general-field utility-upload-field">
          <span>File Type</span>
          <SearchableSelect ariaLabel="File Type" placeholder="Select an Option" options={[]}
            optionsLoading={false} optionsError="File types are unavailable." />
        </div> : undefined}
        afterActions={swipeClock ? <div className="utility-report-action">
          <button type="button" className="button button-light" disabled>View Swipe Clock Jasper Report</button>
        </div> : undefined} />
      {services && <section className="wizard-card utility-card" aria-label="Generate PDF">
        <div className="step-footer utility-actions utility-standalone-action">
          <button type="button" className="button button-primary" disabled>Generate PDF</button>
        </div>
      </section>}
      {swipeClock && <SwipeClockCrosswalk />}
    </Fragment>)
  }
  if (pathname === menuPaths.nys45) {
    return shell('utility-screen', 'NYS-45', <Nys45Form Select={SearchableSelect} />)
  }
  if (pathname === menuPaths.validator || pathname.startsWith(menuPaths.validator + '/')) {
    return shell('process-validator', 'Process Validator', <ProcessValidator Select={SearchableSelect} Emails={EmailTagsInput} />)
  }
  const kind: BuilderKind = pathname.startsWith(menuPaths.payroll) ? 'payroll-builder' : 'retirement-builder'
  const { pageTitle } = builderRoute(kind, pathname)
  return shell(kind, pageTitle, <BuilderApp key={kind} kind={kind} />)
}

function builderRoute(kind: BuilderKind, pathname: string) {
  const payroll = kind === 'payroll-builder'
  const localPath = payroll ? pathname === menuPaths.payroll ? menuPaths.retirement : pathname.slice(menuPaths.payroll.length) : pathname
  const screen = !payroll && localPath.endsWith('/wage-mappings') ? 'placeholder' : screenFromPath(localPath)
  const builderTitle = payroll ? 'Payroll Builder' : 'Retirement Builder'
  return { screen, isEditFlow: localPath.startsWith('/jobs/edit/'), pageTitle: screen === 'placeholder' ? navigation.find((item) => item.path === pathname)?.label ?? '' : builderTitle }
}

function BuilderApp({ kind }: { kind: BuilderKind }) {
  const payrollBuilder = kind === 'payroll-builder'
  const wizardSteps: Screen[] = payrollBuilder ? [...baseWizardSteps, 'wage-mappings'] : baseWizardSteps
  const builderTitle = payrollBuilder ? 'Payroll Builder' : 'Retirement Builder'
  const builderApi = `${apiBaseUrl}/${kind}`
  const draftKey = `ecs-${kind}-draft`
  const createAttemptKey = `ecs-${kind}-create-attempt`
  const paths = (base: Record<Screen, string>) => Object.fromEntries(Object.entries(base).map(([key, value]) => [key,
    !payrollBuilder ? value : key === 'dashboard' ? '/payroll-builder' : `/payroll-builder${value}`])) as Record<Screen, string>
  const addPaths = paths(retirementAddPaths)
  const editPaths = paths(retirementEditPaths)
  const location = useLocation()
  const routerNavigate = useNavigate()
  const { screen, isEditFlow, pageTitle } = builderRoute(kind, location.pathname)
  const isWizard = screen !== 'dashboard' && screen !== 'placeholder'
  const requestedJobId = isEditFlow && typeof location.state?.jobId === 'number' ? location.state.jobId : null
  const [initialDraft] = useState(() => {
    const draft = isWizard ? readDraft(isEditFlow ? 'edit' : 'add', draftKey) : null
    return requestedJobId === null || draft?.jobId === requestedJobId ? draft : null
  })
  const [showSettings, setShowSettings] = useState(false); const [saveError, setSaveError] = useState(''); const [saving, setSaving] = useState(false); const savingRef = useRef(false)
  const [saveMessage, setSaveMessage] = useState('')
  useEffect(() => { setSaveMessage('') }, [kind])
  useEffect(() => { if (isWizard) setSaveMessage('') }, [isWizard])
  useEffect(() => {
    if (!saveError) return
    const alert = document.querySelector<HTMLElement>('[data-save-error]')
    alert?.scrollIntoView({ block: 'center' })
    alert?.focus({ preventScroll: true })
  }, [saveError])
  const [enable, setEnable] = useState(initialDraft?.enable ?? true); const [fileName, setFileName] = useState(initialDraft?.fileName ?? ''); const [draftFileFormat, setFileFormat] = useState(initialDraft?.fileFormat ?? ''); const [description, setDescription] = useState(initialDraft?.description ?? ''); const [outputFileNameFormat, setOutputFileNameFormat] = useState(initialDraft?.outputFileNameFormat ?? ''); const [storeResultsToTable, setStoreResultsToTable] = useState(initialDraft?.storeResultsToTable ?? false); const [selectedFile, setSelectedFile] = useState(initialDraft?.selectedFile ?? '')
  const [reportSource, setReportSource] = useState<ReportSource>(initialDraft?.reportSource ?? (isEditFlow || payrollBuilder ? 'csv' : defaultNewReportSource))
  const [schedule, setSchedule] = useState<ScheduleValues>(initialDraft?.schedule ?? emptySchedule); const [includeHeader, setIncludeHeader] = useState(initialDraft?.includeHeader ?? false); const [mappingRows, setMappingRows] = useState<MappingRow[]>(initialDraft?.mappingRows ?? []); const [fileSettings, setFileSettings] = useState<FileSettingsValues>(initialDraft?.fileSettings ?? emptyFileSettings)
  const [wageMappings, setWageMappings] = useState<WageMapping[]>(initialDraft?.wageMappings ?? [])
  const [grouping, setGrouping] = useState<string[]>(initialDraft?.grouping ?? [])
  const [mergeFiles, setMergeFiles] = useState(initialDraft?.mergeFiles ?? false); const [subscriptions, setSubscriptions] = useState<Subscription[]>(initialDraft?.subscriptions ?? [])
  const [retirementJobs, setRetirementJobs] = useState<RetirementBuilderApiJob[]>([]); const [jobsStatus, setJobsStatus] = useState<JobsStatus>('loading'); const [selectedJobId, setSelectedJobId] = useState<number | null>(initialDraft?.jobId ?? null); const [filters, setFilters] = useState<TableFilters>({}); const [options, setOptions] = useState({ values: emptyOptions, loading: true, error: '' })
  const jobListRequests = useRef(createJobListRequestGuard())
  const [storedStartDateTime, setStoredStartDateTime] = useState(initialDraft?.storedStartDateTime)
  const [validatedSteps, setValidatedSteps] = useState<Partial<Record<Screen, boolean>>>({})
  const [editLoadError, setEditLoadError] = useState('')
  const [editLoadAttempt, setEditLoadAttempt] = useState(0)
  const [uploadError, setUploadError] = useState('')
  const [importing, setImporting] = useState(false)
  const uploadRequest = useRef(0)
  useLayoutEffect(() => {
    if (screen === 'dashboard') {
      uploadRequest.current += 1
      setImporting(false)
    }
  }, [screen])
  const createAttempt = useRef<CreateAttempt | null>(null)
  const fileFormat = configuredFileFormat(draftFileFormat, options.values.fileFormats)
  const fixedFormat = fileFormat.trim().toUpperCase() === 'FIXED'
  const generalErrors = generalFieldErrors(fileName, fileFormat)
  const invalidGeneral = Object.values(generalErrors).some(Boolean)
  const manualOnlyDraft = !Object.values(schedule).some(Boolean)
  const scheduleErrors = {
    startDate: payrollBuilder && !manualOnlyDraft && !schedule.startDate
      ? 'Choose a start date for a scheduled payroll job.'
      : schedule.startDate && (!/^\d{4}-/.test(schedule.startDate) || schedule.startDate < earliestStartDate)
      ? 'Choose a date between 1753-01-01 and 9999-12-31.' : '',
    buildFrequency: schedule.buildFrequency ? '' : 'Select a build frequency.',
    hour: validWholeNumber(schedule.hour, 1, 12) ? '' : 'Select an hour from 1 to 12.',
    minute: validWholeNumber(schedule.minute, 0, 59) ? '' : 'Select a minute from 00 to 59.',
    meridiem: schedule.meridiem ? '' : 'Select AM or PM.',
    week: !schedule.week && ['Weekly', 'Bi-Weekly'].includes(schedule.buildFrequency) ? 'Select a day of the week.' : '',
  }
  const payrollColumns = options.values.payrollMappingColumns
  const requiresMappingDefault = (source: string) => {
    if (reportSource !== 'companyPayroll' || !payrollColumns.length || !source) return false
    const normalized = source.toLowerCase()
    const { mappingColumnLabels, payrollMappingColumnKeys } = options.values
    return !payrollColumns.some((label) => label.toLowerCase() === normalized)
      && !payrollMappingColumnKeys.some((key) => key.toLowerCase() === normalized
        || mappingColumnLabels[key]?.toLowerCase() === normalized)
  }
  const invalidMapping = !mappingRows.length || mappingRows.some((row) => {
    const fixedLengthRequired = fixedFormat && !(includeHeader && ['H', 'HEADER'].includes(row.recordType.trim().toUpperCase()))
    const { minimum, maximum } = mappingLengthLimits(row.format, fixedLengthRequired)
    return !row.field.trim() || (requiresMappingDefault(row.mapping.trim() || row.field.trim()) && !row.defaultValue)
      || (row.startPosition.trim() && !validWholeNumber(row.startPosition))
      || !validWholeNumber(row.length.trim() || '0', minimum, maximum)
  })
  const loadingEditJob = requestedJobId !== null && requestedJobId !== selectedJobId
  const awaitingJob = isEditFlow && (loadingEditJob || selectedJobId === null)
  const restoringStartDateTime = isEditFlow && screen === 'schedule' && storedStartDateTime === undefined
  const editDetailsId = loadingEditJob ? requestedJobId : restoringStartDateTime ? selectedJobId : null
  const dashboardJobs = useMemo(() => retirementJobs.map(toDashboardJob), [retirementJobs])
  useEffect(() => {
    if (!isWizard) return
    const controller = new AbortController()
    setOptions((current) => ({ ...current, loading: true, error: '' }))
    fetch(`${builderApi}/options`, { signal: controller.signal, cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error(`Unable to load ${builderTitle} options`)
        return response.json() as Promise<RetirementBuilderOptions>
      })
      .then((values) => {
        if (!controller.signal.aborted) setOptions({ values: { ...emptyOptions, ...values }, loading: false, error: '' })
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setOptions((current) => ({ ...current, loading: false, error: `Unable to load ${builderTitle} options.` }))
        }
      })
    return () => controller.abort()
  }, [isWizard])
  useEffect(() => {
    if (screen !== 'dashboard') return
    const controller = new AbortController()
    setJobsStatus('loading')
    void jobListRequests.current.apply(
      () => fetchRetirementJobs(controller.signal, kind),
      (jobs) => { setRetirementJobs(jobs); setJobsStatus('ready') },
      controller.signal,
    ).catch(() => {
      if (!controller.signal.aborted) { setRetirementJobs([]); setJobsStatus('error') }
    })
    return () => controller.abort()
  }, [screen])
  useEffect(() => { setSaveError(''); setShowSettings(false) }, [location.pathname])
  useEffect(() => {
    if (awaitingJob && requestedJobId === null) routerNavigate(addPaths.dashboard, { replace: true })
  }, [awaitingJob, requestedJobId, routerNavigate])
  useEffect(() => { try { if (!isWizard) { sessionStorage.removeItem(draftKey); return } if (awaitingJob) return; const draft: Draft = { mode: isEditFlow ? 'edit' : 'add', jobId: selectedJobId, enable, fileName, fileFormat, description, outputFileNameFormat, storeResultsToTable, selectedFile, reportSource, schedule, storedStartDateTime, includeHeader, mappingRows, mergeFiles, subscriptions, fileSettings, wageMappings, grouping }; sessionStorage.setItem(draftKey, JSON.stringify(draft)) } catch { /* session storage unavailable: draft is simply not kept across refresh */ } }, [awaitingJob, description, enable, fileFormat, fileName, fileSettings, includeHeader, isEditFlow, isWizard, mappingRows, mergeFiles, outputFileNameFormat, reportSource, schedule, selectedFile, selectedJobId, storeResultsToTable, storedStartDateTime, subscriptions, wageMappings, grouping])
  useEffect(() => {
    if (isWizard && !awaitingJob && screen !== 'general' && invalidGeneral) {
      setValidatedSteps((current) => ({ ...current, general: true }))
      routerNavigate((isEditFlow ? editPaths : addPaths).general, { replace: true })
    }
  }, [awaitingJob, invalidGeneral, isEditFlow, isWizard, routerNavigate, screen])

  const clearCreateAttempt = () => {
    createAttempt.current = null
    try { sessionStorage.removeItem(createAttemptKey) } catch { /* storage unavailable */ }
  }

  const validateBefore = (target: number, edit = isEditFlow) => {
    if (target > 0 && importing) return false
    const invalid = [invalidGeneral, !manualOnlyDraft && Object.values(scheduleErrors).some(Boolean), invalidMapping]
    const index = invalid.findIndex((failed, step) => failed && step < target)
    if (index === -1) return true
    const step = wizardSteps[index]
    setValidatedSteps((current) => ({ ...current, [step]: true }))
    routerNavigate((edit ? editPaths : addPaths)[step])
    // Errors can sit above the viewport; scroll to the first one once the step has rendered.
    window.setTimeout(() => document.querySelector('[aria-invalid="true"], .field-error')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150)
    return false
  }

  const navigate = (next: Screen, edit = isEditFlow) => {
    if (!validateBefore(wizardSteps.indexOf(next), edit)) return
    if (next === 'dashboard') {
      uploadRequest.current += 1
      setImporting(false)
    }
    routerNavigate((edit ? editPaths : addPaths)[next])
  }

  const importWorkbook = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    event.target.value = ''
    const request = ++uploadRequest.current
    setUploadError('')
    if (!isExcelFile(file)) {
      setImporting(false)
      setUploadError('Choose an Excel workbook ending in .xlsx or .xls.')
      return
    }

    setImporting(true)
    try {
      const fields = await readExcelMappings(file, { includeSourceColumns: payrollBuilder })
      if (request !== uploadRequest.current) return
      if (!fields.length) {
        setUploadError('The first worksheet has no mapping fields. Add fields and try again.')
        return
      }
      setMappingRows(fields.map((field) => toMappingRow(isEditFlow ? { ...field, startPosition: '0', length: '0' } : field)))
      setSelectedFile(file.name)
    } catch {
      if (request === uploadRequest.current) setUploadError('Unable to read this workbook. Open it in Excel, save a valid copy, and try again.')
    } finally {
      if (request === uploadRequest.current) setImporting(false)
    }
  }
  const resetForm = () => { setSelectedJobId(null); setSaveError(''); setEnable(true); setFileName(''); setFileFormat(''); setDescription(''); setOutputFileNameFormat(''); setStoreResultsToTable(false); setSelectedFile(''); setReportSource(payrollBuilder ? 'csv' : defaultNewReportSource); setWageMappings([]); setGrouping([]); setSchedule(emptySchedule); setStoredStartDateTime(undefined); setIncludeHeader(false); setMergeFiles(false); setSubscriptions([]); setMappingRows([]); setFileSettings(emptyFileSettings) }
  const loadJob = useCallback((job: RetirementBuilderApiJob) => { const general = job.general ?? {}; const jobSchedule = job.schedule ?? {}; setSelectedJobId(job.id); setWageMappings(job.wageMappings ?? []); setGrouping(job.grouping ?? []); setSaveError(''); setEnable(general.enable !== false); setFileName(general.fileName ?? ''); setFileFormat(general.fileFormat ?? ''); setDescription(general.description ?? ''); setOutputFileNameFormat(general.outputFileNameFormat ?? ''); setStoreResultsToTable(Boolean(general.storeResultsToTable)); setSelectedFile(general.selectedFile ?? ''); setReportSource(general.reportSource ?? 'csv'); setSchedule(jobSchedule.startDate === null ? emptySchedule : {
      startDate: jobSchedule.startDate ?? '',
      buildFrequency: jobSchedule.buildFrequency ?? scheduleDefaults.buildFrequency,
      hour: jobSchedule.hour ?? scheduleDefaults.hour,
      minute: jobSchedule.minute ?? scheduleDefaults.minute,
      meridiem: jobSchedule.meridiem ?? scheduleDefaults.meridiem,
      week: jobSchedule.week ?? scheduleDefaults.week,
    }); setStoredStartDateTime(jobSchedule.startDateTime ?? null); setIncludeHeader(job.mapping?.includeHeader ?? true); setMappingRows(normalizeMappingRows(job.mapping?.rows ?? [])); setMergeFiles(Boolean(job.subscriptions?.mergeFiles)); setSubscriptions((job.subscriptions?.rows ?? []).map(toSubscription)); setFileSettings({ sortingOrder: (job.fileSettings?.sortingOrder ?? []).map((row) => ({ orderBy: row.orderBy ?? '', mappingColumn: row.mappingColumn ?? '' })), conditionalStatements: (job.fileSettings?.conditionalStatements ?? []).map((row) => ({ mappingColumn: row.mappingColumn ?? '', condition: row.condition ?? '', value: row.value ?? '', valueType: row.valueType })) }) }, [])
  useEffect(() => {
    if (editDetailsId === null) return
    const controller = new AbortController()
    const fallback = `Unable to load the selected ${builderTitle} job.`
    setEditLoadError('')
    const load = async () => {
      try {
        const response = await fetch(`${builderApi}/jobs/${editDetailsId}`, { signal: controller.signal })
        if (!response.ok) throw new Error(await readSaveError(response, fallback))
        const job = normalizeApiJob(await response.json() as RetirementBuilderApiJob)
        if (job.id !== editDetailsId) throw new Error(fallback)
        if (controller.signal.aborted) return
        if (loadingEditJob) loadJob(job)
        else setStoredStartDateTime(job.schedule?.startDateTime ?? null)
      } catch (error) {
        if (!controller.signal.aborted && loadingEditJob) setEditLoadError(error instanceof Error && !(error instanceof TypeError) ? error.message : fallback)
      }
    }
    void load()
    return () => controller.abort()
  }, [editDetailsId, editLoadAttempt, loadJob, loadingEditJob])
  const startAdd = () => {
    clearCreateAttempt()
    setValidatedSteps({})
    setUploadError('')
    resetForm()
    navigate('general', false)
  }
  const startEdit = (jobId: number) => {
    setSelectedJobId(null)
    setValidatedSteps({})
    setUploadError('')
    setEditLoadError('')
    routerNavigate(editPaths.general, { state: { jobId } })
  }
  const saveJob = async () => {
    if (savingRef.current || !validateBefore(wizardSteps.length)) return
    if (isEditFlow && selectedJobId === null) {
      setSaveError('This job could not be found. Return to the dashboard and select it again.')
      return
    }
    setValidatedSteps((current) => ({ ...current, subscriptions: true }))
    setSaveError('')
    const subscriptionRows = subscriptions.filter((row) =>
      row.companyId !== undefined || row.client.trim() || row.email.trim() || row.emailDraft?.trim(),
    )
    const clientIds = subscriptionRows.map((row) => row.companyId === undefined ? parseClientId(row.client) : '')
    if (clientIds.some((id) => id === null)) {
      setSaveError(reportSource === 'companyPayroll' ? 'Select a payroll company for every subscription row.' : 'Select a positive client ID for every subscription row.')
      return
    }
    const emails = subscriptionRows.map(subscriptionEmails)
    if (emails.some((row) => row.some((email) => !validEmail(email)))) {
      if (payrollBuilder) navigate('subscriptions')
      return
    }

    const body = JSON.stringify({
      ...(payrollBuilder ? { wageMappings, grouping } : {}),
      general: { fileName, fileFormat, description, outputFileNameFormat, enable, storeResultsToTable, reportSource },
      schedule: manualOnlyDraft ? { startDate: null } : { ...schedule, startDate: schedule.startDate || null, week: schedule.week || undefined },
      mapping: { includeHeader, rows: mappingRows.map(({ dataSetNo, colSeqNo, field, startPosition, length, recordType, defaultValue, mapping, format }) => ({
        dataSetNo, colSeqNo, field, startPosition: startPosition.trim() || '0', length: length.trim() || '0', recordType, defaultValue, mappingColumn: mapping, format,
      })) },
      subscriptions: { mergeFiles, rows: subscriptionRows.map((row, index) => ({
        client: String(clientIds[index]), companyId: row.companyId, email: emails[index].join(', '),
      })) },
      fileSettings: {
        ...fileSettings,
        sortingOrder: normalizeSortingPriorities(fileSettings.sortingOrder),
      },
    })
    savingRef.current = true
    setSaving(true)
    try {
      const isUpdate = selectedJobId !== null
      const endpoint = `${builderApi}/jobs${isUpdate ? `/${selectedJobId}` : ''}`
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (!isUpdate) {
        const fingerprint = bytesToHex(sha256(new TextEncoder().encode(body)))
        const prior = createAttempt.current ?? readCreateAttempt(createAttemptKey)
        const attempt = prior?.fingerprint === fingerprint
          ? prior
          : { fingerprint, key: bytesToHex(crypto.getRandomValues(new Uint8Array(16))) }
        createAttempt.current = attempt
        try { sessionStorage.setItem(createAttemptKey, JSON.stringify(attempt)) } catch { /* in-memory retries still work */ }
        headers['Idempotency-Key'] = attempt.key
      }
      const response = await fetch(endpoint, { method: isUpdate ? 'PUT' : 'POST', headers, body })
      if (!response.ok) throw new Error(await readSaveError(response))
      let saved: RetirementBuilderApiJob
      try { saved = normalizeApiJob(await response.json() as RetirementBuilderApiJob) }
      catch { throw new Error(`Unexpected response from the ${builderTitle} service.`) }
      if (!isUpdate) clearCreateAttempt()
      jobListRequests.current.invalidate()
      setRetirementJobs((jobs) => mergeSavedJob(jobs, saved))
      setJobsStatus('ready')
      setSelectedJobId(saved.id)
      setSaveMessage(`Job “${saved.general?.fileName ?? fileName}” ${isUpdate ? 'was updated' : 'was created'} successfully.`)
      navigate('dashboard')
    } catch (error) {
      setSaveError(error instanceof TypeError ? `Unable to reach the ${builderTitle} service. Please try again.` : error instanceof Error ? error.message : `Unable to save ${builderTitle} job`)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }
  const updateFilter = (index: number, value: string) => setFilters((current) => value ? { ...current, [index]: value } : Object.fromEntries(Object.entries(current).filter(([key]) => Number(key) !== index)))
  const updateMappingRow = (id: number, patch: Partial<MappingRow>) => setMappingRows((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row))
  const addMappingRow = (dataset?: number) => setMappingRows((current) => {
    const rows = normalizeDatasetSequences(current)
    return [...rows, toMappingRow({ ...nextMappingPosition(rows, dataset), recordType: 'Detail', startPosition: '0', length: '0' })]
  })
  const title = screen === 'dashboard' || screen === 'placeholder' ? '' : isEditFlow ? 'Edit Job' : 'Add New Job'
  const content = (() => {
    if (screen === 'dashboard') return <Dashboard jobs={dashboardJobs} status={jobsStatus} filters={filters} onFilterChange={updateFilter} onAdd={startAdd} onEdit={startEdit}
      saveMessage={saveMessage} onDismissSaveMessage={() => setSaveMessage('')}
      onRunSettled={(id, result) => {
        if (result) setRetirementJobs((jobs) => jobs.map((job) => job.id === id ? { ...job, Job_Last_Status: result } : job))
        void jobListRequests.current.apply(() => fetchRetirementJobs(undefined, kind), setRetirementJobs)
          .catch(() => { /* Keep the current dashboard state. */ })
      }}
    />
    if (screen === 'placeholder') return <section className="blank-page" aria-label={`${pageTitle} blank page`} />
    if (awaitingJob) return <div className="edit-job-state">
      {editLoadError ? <>
        <p role="alert">{editLoadError}</p>
        <button type="button" className="button button-light" onClick={() => {
          setEditLoadError('')
          setEditLoadAttempt((attempt) => attempt + 1)
        }}>Retry</button>
      </> : <p role="status">Loading job details…</p>}
    </div>
    if (screen === 'general') return <GeneralStep
      fileName={fileName} fileFormat={fileFormat} description={description} outputFileNameFormat={outputFileNameFormat}
      reportSource={reportSource}
      isEdit={isEditFlow} enable={enable} onEnableChange={setEnable}
      storeResultsToTable={storeResultsToTable} selectedFile={selectedFile} importing={importing} uploadError={uploadError}
      errors={validatedSteps.general ? generalErrors : undefined}
      onFileNameChange={setFileName} onFileFormatChange={setFileFormat} onDescriptionChange={setDescription}
      onOutputFileNameFormatChange={setOutputFileNameFormat} onStoreResultsChange={setStoreResultsToTable}
      onFileChange={importWorkbook} onCancel={() => navigate('dashboard')}
      onSubmit={(event) => { event.preventDefault(); navigate('schedule') }}
    />
    if (screen === 'schedule') return <ScheduleStep schedule={schedule}
      errors={validatedSteps.schedule ? scheduleErrors : undefined}
      onChange={(patch) => setSchedule((current) => ({ ...current, ...patch }))}
      onBack={() => navigate('general')} onNext={() => navigate('mapping')}
    />
    if (screen === 'mapping') return <MappingStep requiresDefault={requiresMappingDefault} includeHeader={includeHeader} rows={mappingRows} fixed={fixedFormat}
      onAddRow={addMappingRow}
      validate={!!validatedSteps.mapping} onHeaderChange={setIncludeHeader} onRowChange={updateMappingRow}
      onDelete={(id) => setMappingRows((rows) => rows.filter((row) => row.id !== id))}
      onOpenSettings={() => setShowSettings(true)} onBack={() => navigate('schedule')} onNext={() => navigate('subscriptions')}
    />
    if (screen === 'wage-mappings') return <WageMappingsStep wageMappings={wageMappings} onWagesChange={setWageMappings}
      subscriptions={subscriptions} error={saveError} saving={saving} onBack={() => navigate('subscriptions')} onFinish={saveJob} />
    return <SubscriptionsStep reportSource={reportSource} mergeFiles={mergeFiles} subscriptions={subscriptions} error={saveError}
      saving={saving} validate={!!validatedSteps.subscriptions} onMergeChange={setMergeFiles}
      onClientChange={(id, client) => setSubscriptions((rows) => rows.map((row) => row.id === id ? { ...row, client } : row))}
      onCompanyChange={(id, companyId) => setSubscriptions((rows) => rows.map((row) => row.id === id ? { ...row, client: '', companyId } : row))}
      onEmailChange={(id, email, emailDraft) => setSubscriptions((rows) => rows.map((row) => row.id === id ? { ...row, email, emailDraft } : row))}
      onAdd={() => setSubscriptions((rows) => [...rows, newSubscription()])}
      onDelete={(id) => setSubscriptions((rows) => rows.filter((row) => row.id !== id))}
      onNext={payrollBuilder ? () => navigate('wage-mappings') : undefined}
      onBack={() => navigate('mapping')} onFinish={saveJob}
    />
  })()
  return <BuilderContext.Provider value={{ kind, api: builderApi, title: builderTitle }}>
    <OptionsContext.Provider value={options}>
      {screen === 'dashboard' || screen === 'placeholder' ? content : <WizardCard title={title} activeStep={screen} stepsDisabled={awaitingJob} onCancel={() => navigate('dashboard')} onNavigate={navigate} headerActions={screen === 'mapping' ? <button type="button" className="button button-primary" disabled={awaitingJob} onClick={() => addMappingRow()}><span className="button-icon"><ToolIcon name="plus" /></span>Add Dataset</button> : screen === 'general' && isEditFlow ? <button type="button" className="button button-light" onClick={() => navigate('dashboard')}>Cancel</button> : undefined}>{content}</WizardCard>}
      {showSettings && <FileSettingsModal reportSource={reportSource} mappingRows={mappingRows} payrollGrouping={payrollBuilder ? grouping : undefined} initialSorting={fileSettings.sortingOrder} initialConditional={fileSettings.conditionalStatements} onSave={(sortingOrder, conditionalStatements, nextGrouping) => { setFileSettings({ sortingOrder, conditionalStatements }); if (payrollBuilder) setGrouping(nextGrouping); setShowSettings(false) }} onClose={() => setShowSettings(false)} />}
    </OptionsContext.Provider>
  </BuilderContext.Provider>
}

function ToolIcon({ name }: { name: 'layers' | 'plus' | 'trash' }) { if (name === 'plus') return <Plus aria-hidden="true" />; if (name === 'trash') return <Trash2 aria-hidden="true" />; return <Layers aria-hidden="true" /> }
function WizardCard({ title, activeStep, stepsDisabled, onCancel, onNavigate, headerActions, children }: { title: string; activeStep: Screen; stepsDisabled: boolean; onCancel: () => void; onNavigate: (screen: Screen) => void; headerActions?: ReactNode; children: ReactNode }) { const steps: { key: Screen; label: string }[] = [{ key: 'general', label: 'General' }, { key: 'schedule', label: 'Schedule' }, { key: 'mapping', label: 'Mapping' }, { key: 'subscriptions', label: 'Subscriptions' }]; const { kind } = useContext(BuilderContext); if (kind === 'payroll-builder') steps.push({ key: 'wage-mappings', label: 'Wage Mappings' }); return <><div className="wizard-steps-shell"><nav className="wizard-steps" aria-label="Job setup steps">{steps.map((step, index) => <button className={`wizard-step ${activeStep === step.key ? 'active' : ''}`} key={step.key} aria-label={`Step ${index + 1}: ${step.label}`} aria-current={activeStep === step.key ? 'step' : undefined} disabled={stepsDisabled} onClick={() => onNavigate(step.key)}><span className="step-number" aria-hidden="true">{index + 1}</span><span>{step.label}</span></button>)}</nav></div><section className="wizard-card"><div className="card-heading"><h2>{title}</h2><div className="card-heading-actions">{headerActions}{activeStep !== 'general' && <button className="button button-light" onClick={onCancel}>Cancel</button>}</div></div>{children}</section></> }
const jobsPerPage = 10
const jobSortCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function Dashboard({ jobs, status, filters, onFilterChange, onAdd, onEdit, onRunSettled, saveMessage, onDismissSaveMessage }: {
  saveMessage: string
  onDismissSaveMessage: () => void
  jobs: DashboardJob[]
  status: JobsStatus
  filters: TableFilters
  onFilterChange: (index: number, value: string) => void
  onAdd: () => void
  onEdit: (jobId: number) => void
  onRunSettled: (jobId: number, result?: 'Success' | 'Failed') => void
}) {
  const builder = useContext(BuilderContext)
  const headings = ['File Name', 'Description', 'Modified On', 'Last Run Date', 'Run Day', 'Run Time', 'Schedule Type', 'File Type', 'Is Active', 'Status']
  const [sort, setSort] = useState<{ index: number; direction: 'asc' | 'desc' } | null>(null)
  const [page, setPage] = useState(1)
  const [jobScope, setJobScope] = useState<'active' | 'disabled'>('active')
  const tabsId = useId()
  const tableScroll = useRef<HTMLDivElement>(null)
  const [selectedJobs, setSelectedJobs] = useState<number[]>([])
  const [runTarget, setRunTarget] = useState<DashboardJob | null>(null)
  const [runningJobId, setRunningJobId] = useState<number | null>(null)
  const [runError, setRunError] = useState('')
  const [runResult, setRunResult] = useState<JobRun | null>(null)
  const [downloads, setDownloads] = useState<Array<JobRunFile & { url: string }>>([])
  const [downloadError, setDownloadError] = useState('')
  const [templateLoading, setTemplateLoading] = useState(false)
  const [templateError, setTemplateError] = useState('')
  const downloadPayrollTemplate = async () => {
    setTemplateLoading(true)
    setTemplateError('')
    try {
      const response = await fetch(`${builder.api}/options`, { cache: 'no-store' })
      if (!response.ok) throw new Error('Unable to load payroll mapping columns.')
      const options = await response.json() as RetirementBuilderOptions
      writeFile(payrollMappingWorkbook(options.mappingColumnLabels), 'payroll_builder_mappings.xlsx')
    } catch {
      setTemplateError('Unable to download the payroll template. Try again.')
    } finally {
      setTemplateLoading(false)
    }
  }
  const delimiter = runResult?.delimiter
  const running = runningJobId !== null
  const valueFor = useCallback((job: DashboardJob, index: number) => index === 9 && job.id === runningJobId
    ? 'In Progress' : job.values[index] ?? '', [runningJobId])
  const sortedJobs = useMemo(() => {
    const activeFilters = Object.entries(filters)
      .map(([index, value]) => [Number(index), value.trim().toLowerCase()] as const)
      .filter(([, value]) => value)
    const matches = jobs.filter((job) => job.enabled === (jobScope === 'active') && activeFilters.every(([index, value]) =>
      valueFor(job, index).toLowerCase().includes(value)
    ))
    if (sort) {
      matches.sort((left, right) => {
        const comparison = jobSortCollator.compare(valueFor(left, sort.index), valueFor(right, sort.index))
        return sort.direction === 'asc' ? comparison : -comparison
      })
    }
    return matches
  }, [jobs, jobScope, filters, sort, valueFor])
  const pageCount = Math.max(1, Math.ceil(sortedJobs.length / jobsPerPage))
  const currentPage = Math.min(page, pageCount)
  const firstJobIndex = (currentPage - 1) * jobsPerPage
  const visibleJobs = sortedJobs.slice(firstJobIndex, firstJobIndex + jobsPerPage)
  const jobRange = visibleJobs.length === 1 ? firstJobIndex + 1 : `${firstJobIndex + 1}–${firstJobIndex + visibleJobs.length}`
  const selection = visibleJobs.filter((job) => selectedJobs.includes(job.id))
  const selected = selection.length === 1 ? selection[0] : undefined
  const allVisibleSelected = visibleJobs.length > 0 && selection.length === visibleJobs.length

  useEffect(() => { setPage((previous) => Math.min(previous, pageCount)) }, [pageCount])

  const goToPage = (nextPage: number) => {
    setPage(nextPage)
    setSelectedJobs([])
    setRunResult(null)
    setRunError('')
    tableScroll.current?.scrollTo({ top: 0 })
  }
  const changeJobScope = (nextScope: 'active' | 'disabled') => {
    if (nextScope === jobScope) return
    setJobScope(nextScope)
    onFilterChange(8, '') // The tab now supplies the active/disabled filter.
    goToPage(1)
  }
  const toggleSort = (index: number) => {
    setSort((current) => current?.index === index
      ? { index, direction: current.direction === 'asc' ? 'desc' : 'asc' }
      : { index, direction: 'asc' })
    goToPage(1)
  }
  const updateDashboardFilter = (index: number, value: string) => {
    onFilterChange(index, value)
    goToPage(1)
  }
  const selectJob = (jobId: number) => {
    setSelectedJobs((current) => current.includes(jobId) ? current.filter((id) => id !== jobId) : [...current, jobId])
    setRunResult(null)
    setRunError('')
  }
  const toggleAll = () => {
    setSelectedJobs(allVisibleSelected ? [] : visibleJobs.map((job) => job.id))
    setRunResult(null)
    setRunError('')
  }
  const runSelectedJob = async (job: DashboardJob, dates: URLSearchParams) => {
    if (running) return
    setRunTarget(null)
    setRunningJobId(job.id)
    setRunResult(null)
    setRunError('')
    try {
      const query = dates.size ? `?${dates}` : ''
      const response = await fetch(`${builder.api}/jobs/${job.id}/run${query}`, { method: 'POST' })
      if (!response.ok) throw new Error(await readSaveError(response, 'Unable to run the job.'))
      setRunResult(await response.json() as JobRun)
      onRunSettled(job.id, 'Success')
    } catch (cause) {
      setRunError(cause instanceof TypeError
        ? `Unable to reach the ${builder.title} service.`
        : cause instanceof Error ? cause.message : 'Unable to run the job.')
      onRunSettled(job.id, cause instanceof TypeError ? undefined : 'Failed')
    } finally {
      setRunningJobId(null)
    }
  }
  useEffect(() => {
    setDownloadError('')
    const files = runResult?.files ?? (runResult?.fileName ? [runResult] : [])
    const links = files.map(({ fileName, csv, excelRows }) => ({
      fileName, csv, excelRows, url: URL.createObjectURL(new Blob([csv], {
        type: reportMimeType(fileName, excelRows),
      })),
    }))
    setDownloads(links)
    return () => links.forEach(({ url }) => URL.revokeObjectURL(url))
  }, [runResult])

  const downloadExcel = ({ fileName, csv, excelRows }: JobRunFile, delimiter: string) => {
    setDownloadError('')
    try {
      writeFile(reportWorkbook(csv, delimiter, excelRows), excelDownloadFileName(fileName))
    } catch {
      setDownloadError('Unable to create the Excel download. You can still download the report file.')
    }
  }

  return <section className="dashboard-card">
    {saveMessage && <SaveConfirmation message={saveMessage} onDismiss={onDismissSaveMessage} />}
    <div className="dashboard-actions jobs-actions">
      <div className="job-status-tabs" role="tablist" aria-label="Job status">
        {(['active', 'disabled'] as const).map((scope) => <button key={scope} type="button" role="tab"
          id={`${tabsId}-${scope}`} aria-controls={`${tabsId}-panel`} aria-selected={jobScope === scope}
          aria-label={`${scope === 'active' ? 'Active Jobs' : 'Disabled Jobs'} (${jobs.filter((job) => job.enabled === (scope === 'active')).length})`}
          tabIndex={jobScope === scope ? 0 : -1} disabled={running} data-job-scope={scope}
          className={jobScope === scope ? 'selected' : ''} onClick={() => changeJobScope(scope)}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const next = event.key === 'Home' ? 'active' : event.key === 'End' ? 'disabled'
              : scope === 'active' ? 'disabled' : 'active'
            changeJobScope(next)
            event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-job-scope="${next}"]`)?.focus()
          }}>
          <span>{scope === 'active' ? 'Active Jobs' : 'Disabled Jobs'}</span>
          <span className="job-status-count" aria-hidden="true">{jobs.filter((job) => job.enabled === (scope === 'active')).length}</span>
        </button>)}
      </div>
      {builder.kind === 'payroll-builder'
        ? <button className="button button-primary" disabled={templateLoading} onClick={downloadPayrollTemplate}>{templateLoading ? 'Loading…' : 'Template'} <span aria-hidden="true">⇩</span></button>
        : <a className="button button-primary" href="/mapped_payroll_columns_HDT.xlsx" download="mapped_payroll_columns_HDT.xlsx">Template <span aria-hidden="true">⇩</span></a>}
      <button className="button button-primary" onClick={onAdd}>Add</button>
      <button className="button button-primary" disabled={!selected} onClick={() => selected && onEdit(selected.id)}>Edit</button>
      <button className="button button-primary" disabled={!selected || running} onClick={() => selected && setRunTarget(selected)}>
        {running ? 'Running…' : 'Run'}
      </button>
    </div>
    {status === 'error' && <p className="dashboard-action-message" role="alert"><strong>Jobs could not be loaded.</strong> Check your connection and refresh the page to try again.</p>}
    {selected && <p className="dashboard-guidance">Select Edit to change this job, or Run to generate its report.</p>}
    {templateError && <p className="dashboard-action-message" role="alert">{templateError}</p>}
    {runError && <p className="dashboard-action-message" role="alert">{runError}</p>}
    {runResult && <div className="dashboard-action-message" role="status">
      {runResult.rowCount === 0 && !(runResult.files?.length ?? Number(Boolean(runResult.fileName)))
        ? 'No matching records. No files generated.'
        : `Generated ${runResult.rowCount} rows. Saved ${runResult.storedRows} rows to the database.`}
      {runResult.emailDelivery && <div>{reportEmailMessage(runResult.emailDelivery)}</div>}
      {downloads.length > 0 && <div className="report-downloads">
        {downloads.map((file) => <div className="report-download" key={file.fileName}>
          <a href={file.url} download={file.fileName}>{downloads.length === 1 ? 'Download Report' : file.fileName}</a>
          {delimiter?.length === 1 && <button type="button" className="report-excel-button"
            aria-label={downloads.length === 1 ? undefined : `Download Excel for ${file.fileName}`}
            onClick={() => downloadExcel(file, delimiter)}>Download Excel</button>}
        </div>)}
      </div>}
    </div>}
    {downloadError && <p className="dashboard-action-message" role="alert">{downloadError}</p>}
    <TableViewport className="jobs-table-wrap" ref={tableScroll} role="tabpanel" id={`${tabsId}-panel`}
      aria-labelledby={`${tabsId}-${jobScope}`} tabIndex={0}>
      <table className="jobs-table">
        <caption className="sr-only">{builder.title} scheduled jobs</caption>
        <thead><tr>
          <th scope="col" className="jobs-select-column"><input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} disabled={running} aria-label="Select all visible jobs" /></th>
          {headings.map((heading, index) => <th scope="col" key={heading} aria-sort={sort?.index === index ? sort.direction === 'asc' ? 'ascending' : 'descending' : 'none'}>
            <div className="table-heading-sort">
              <button type="button" className="table-sort-button" onClick={() => toggleSort(index)} aria-label={`Sort by ${heading}`}>{heading}<span aria-hidden="true">{sort?.index === index ? sort.direction === 'asc' ? ' ↑' : ' ↓' : ' ↕'}</span></button>
              <input value={filters[index] ?? ''} onChange={(event) => updateDashboardFilter(index, event.target.value)} aria-label={`Filter ${heading}`} />
            </div>
          </th>)}
        </tr></thead>
        <tbody>{visibleJobs.length ? visibleJobs.map((job) => <tr key={job.id} className={selectedJobs.includes(job.id) ? 'selected-row' : undefined}>
          <td className="jobs-select-cell"><input type="checkbox" checked={selectedJobs.includes(job.id)} onChange={() => selectJob(job.id)} disabled={running} aria-label={`Select ${job.values[0]}`} /></td>
          {headings.map((_, index) => <td key={index} className={index === 9 ? 'status-cell' : ''}>
            {index === 0 ? <button type="button" className="file-name-link" title={valueFor(job, index)} onClick={() => onEdit(job.id)}>{valueFor(job, index)}</button> : valueFor(job, index)}
          </td>)}
        </tr>) : <tr><td className="empty-table" colSpan={headings.length + 1} role={status === 'error' ? 'alert' : undefined}>
          {status === 'error' ? `Unable to load ${builder.title} jobs. Please try again.` : status === 'loading' ? 'Loading…' : 'No matching records found'}
        </td></tr>}</tbody>
      </table>
    </TableViewport>
    {sortedJobs.length > 0 && <nav className="jobs-pagination" aria-label="Job list pagination">
      <span aria-live="polite">{jobRange} of {sortedJobs.length} {sortedJobs.length === 1 ? 'job' : 'jobs'}</span>
      <div className="jobs-pagination-controls">
        <button type="button" className="button button-light" aria-label="Previous page"
          disabled={currentPage === 1 || running} onClick={() => goToPage(currentPage - 1)}>Previous</button>
        <span>Page {currentPage} of {pageCount}</span>
        <button type="button" className="button button-light" aria-label="Next page"
          disabled={currentPage === pageCount || running} onClick={() => goToPage(currentPage + 1)}>Next</button>
      </div>
    </nav>}
    {runTarget && <RunDateDialog jobName={runTarget.values[0]} onCancel={() => setRunTarget(null)}
      onRun={(dates) => void runSelectedJob(runTarget, dates)} />}
  </section>
}

function RunDateDialog({ jobName, onCancel, onRun }: {
  jobName: string
  onCancel: () => void
  onRun: (dates: URLSearchParams) => void
}) {
  const builder = useContext(BuilderContext)
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const start = String(fields.get('start_date') ?? '')
    const end = String(fields.get('end_date') ?? '')
    if ([start, end].some((value) => value && !validIsoDate(value))) {
      setError('Enter valid start and end dates.')
      return
    }
    if (start && end && start !== '1900-01-01' && end !== '1900-01-01' && start > end) {
      setError('Start Date must be on or before End Date.')
      return
    }
    if (builder.kind === 'payroll-builder' && (!start || !end || start === '1900-01-01' || end === '1900-01-01')) {
      setError('Choose a start date and end date for the payroll report.')
      return
    }
    const dates = new URLSearchParams()
    if (start) dates.set('start_date', start)
    if (end) dates.set('end_date', end)
    onRun(dates)
  }

  return <dialog className="run-date-modal" ref={dialog} aria-labelledby="run-date-title"
    onCancel={(event) => { event.preventDefault(); onCancel() }}>
    <form onSubmit={submit}>
      <h2 id="run-date-title">Run job</h2>
      <div className="run-date-body">
      <p>{jobName}</p>
      <div className="run-date-fields" aria-describedby="run-date-help">
        <label>Start Date<input type="date" name="start_date" autoFocus min="0001-01-01" max="9999-12-31"
          onInput={() => setError('')} /></label>
        <label>End Date<input type="date" name="end_date" min="0001-01-01" max="9999-12-31"
          onInput={() => setError('')} /></label>
      </div>
      <small id="run-date-help">{builder.kind === 'payroll-builder' ? 'Select the payroll pay-date range to include.' : manualRunDateHelp}</small>
      <FieldError id="run-date-error" message={error} />
      </div>
      <div className="run-date-actions">
        <button type="button" className="button button-light" onClick={onCancel}>Cancel</button>
        <button type="submit" className="button button-primary">Run</button>
      </div>
    </form>
  </dialog>
}

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? <span className="field-error" id={id} role="alert">{message}</span> : null
}

export function SaveConfirmation({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return <div className="save-confirmation" role="status" aria-atomic="true">
    <div><strong>Job saved</strong><p>{message}</p></div>
    <button type="button" className="button button-light" onClick={onDismiss} aria-label="Dismiss save confirmation">Dismiss</button>
  </div>
}

function GeneralStep({
  fileName, fileFormat, description, outputFileNameFormat, reportSource,
  isEdit, enable, onEnableChange, storeResultsToTable, selectedFile,
  importing, uploadError, errors, onFileNameChange, onFileFormatChange, onDescriptionChange,
  onOutputFileNameFormatChange, onStoreResultsChange, onFileChange, onCancel, onSubmit,
}: {
  fileName: string
  fileFormat: string
  description: string
  outputFileNameFormat: string
  reportSource: ReportSource
  isEdit: boolean
  enable: boolean
  onEnableChange: (value: boolean) => void
  storeResultsToTable: boolean
  selectedFile: string
  importing: boolean
  uploadError: string
  errors?: { fileName: string; fileFormat: string }
  onFileNameChange: (value: string) => void
  onFileFormatChange: (value: string) => void
  onDescriptionChange: (value: string) => void
  onOutputFileNameFormatChange: (value: string) => void
  onStoreResultsChange: (value: boolean) => void
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void
  onCancel: () => void
  onSubmit: (event: FormEvent) => void
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { values, loading, error: optionsError } = useContext(OptionsContext)
  const filenameOptions = values.outputFileNameFormats
  return <form className="form-step general-step" onSubmit={onSubmit} noValidate>
    <div className="general-form-content">
      {optionsError && <p className="dashboard-action-message" role="alert"><strong>Settings could not be loaded.</strong> Check your connection and refresh the page before continuing.</p>}
      <div className="general-fields">
        <div className="general-field">
          <label htmlFor="retirement-file-name">File Name</label>
          <input id="retirement-file-name" value={fileName} required aria-invalid={!!errors?.fileName}
            aria-describedby={errors?.fileName ? 'retirement-file-name-error' : undefined}
            onChange={(event) => onFileNameChange(event.target.value)} />
          <FieldError id="retirement-file-name-error" message={errors?.fileName} />
        </div>
        <div className="general-field">
          <span>File Format</span>
          <SearchableSelect options={[]} value={fileFormat} onValueChange={onFileFormatChange} ariaLabel="File format"
            includeSavedOption={false}
            errorId={errors?.fileFormat ? 'retirement-file-format-error' : undefined} />
          <FieldError id="retirement-file-format-error" message={errors?.fileFormat} />
        </div>
        <label className="general-field general-field-full">Description<textarea value={description} onChange={(event) => onDescriptionChange(event.target.value)} /></label>
        <div className="general-field general-field-full">
          <span>Output File Name Format</span>
          <SearchableSelect options={filenameOptions.map((option) => option.value)}
            optionLabels={Object.fromEntries(filenameOptions.map((option) => [option.value, option.label]))}
            value={loading && !filenameOptions.length ? '' : outputFileNameFormat}
            onValueChange={onOutputFileNameFormatChange} ariaLabel="Output file name format"
            includeSavedOption={false} />
          {reportSource === 'companyPayroll' && outputFileNameFormat.split('_').includes('CLIENT') &&
            <small className="general-field-help">Client ID uses the payroll company ID in file names.</small>}
        </div>
      </div>
      <section className="general-option-section">
        <div className="general-options">
          {isEdit && <label className="general-option">
            <input type="checkbox" checked={enable} onChange={(event) => onEnableChange(event.target.checked)} />
            <span>Enable</span>
          </label>}
          <label className="general-option"><input type="checkbox" checked={storeResultsToTable} onChange={(event) => onStoreResultsChange(event.target.checked)} /><span>Store Results to Table</span></label>
        </div>
      </section>
      <section className="general-upload-section" aria-labelledby="upload-file-heading">
        <div className="general-section-heading"><h3 id="upload-file-heading">File</h3></div>
        <div className="general-upload-zone" aria-busy={importing}>
          <span className="upload-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 3.5h9l5 5V20.5H5z" /><path d="M14 3.5v5h5" /><path d="M12 16V4m0 0 2.5 2.5M12 11l-2.5 2.5" /></svg></span>
          <div className="upload-copy">
            <strong>{importing ? 'Reading workbook…' : selectedFile && !uploadError ? selectedFile : 'Choose an Excel workbook'}</strong>
            <span>{selectedFile && !importing && !uploadError ? 'Mapping fields imported. Only the mappings are saved with the job.' : 'Import mapping fields from an .xlsx or .xls workbook. Only the mappings are saved with the job.'}</span>
          </div>
          <input ref={fileInputRef} type="file" accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={onFileChange} aria-labelledby="upload-file-heading" />
          <button type="button" className="button button-light" onClick={() => fileInputRef.current?.click()}
            aria-describedby={uploadError ? 'retirement-workbook-error' : undefined}>Browse Files</button>
        </div>
        <FieldError id="retirement-workbook-error" message={uploadError} />
      </section>
    </div>
    <div className="general-form-actions">
      <button className="button button-light" type="button" onClick={onCancel}>Cancel</button>
      <button className="button button-primary" type="submit" disabled={importing}>Next: Schedule</button>
    </div>
  </form>
}

function ScheduleStep({ schedule, errors, onChange, onBack, onNext }: {
  schedule: ScheduleValues
  errors?: Record<keyof ScheduleValues, string>
  onChange: (patch: Partial<ScheduleValues>) => void
  onBack: () => void
  onNext: () => void
}) {
  return <div className="form-step schedule-step">
    <div className="schedule-form-content">
      <div className="general-section-heading"><h3>Schedule Details</h3></div>
      <div className="schedule-fields">
        <div className="schedule-field">
          <label htmlFor="retirement-start-date">Start Date</label>
          <input id="retirement-start-date" type="date" min={earliestStartDate} max="9999-12-31" value={schedule.startDate}
            aria-invalid={!!errors?.startDate}
            aria-describedby={errors?.startDate ? 'retirement-start-date-error' : undefined}
            onInput={(event) => onChange({ startDate: event.currentTarget.value })}
            onChange={(event) => onChange({ startDate: event.currentTarget.value })} />
          <FieldError id="retirement-start-date-error" message={errors?.startDate} />
        </div>
        <label className="schedule-field">Build Frequency
          <SearchableSelect options={[]} value={schedule.buildFrequency} onValueChange={(buildFrequency) => onChange({ buildFrequency })} ariaLabel="Build frequency"
            clearLabel="Select frequency" errorId={errors?.buildFrequency ? 'retirement-frequency-error' : undefined} />
          <FieldError id="retirement-frequency-error" message={errors?.buildFrequency} />
        </label>
        <fieldset className="schedule-time-field">
          <legend>Run Time</legend>
          <div className="time-row">
            <SearchableSelect options={[]} value={schedule.hour} onValueChange={(hour) => onChange({ hour })} ariaLabel="Hour" placeholder="Hour" errorId={errors?.hour ? 'retirement-hour-error' : undefined} />
            <SearchableSelect options={[]} value={schedule.minute} onValueChange={(minute) => onChange({ minute })} ariaLabel="Minute" placeholder="Minute" errorId={errors?.minute ? 'retirement-minute-error' : undefined} />
            <SearchableSelect options={[]} value={schedule.meridiem} onValueChange={(meridiem) => onChange({ meridiem })} ariaLabel="AM or PM" placeholder="AM/PM" errorId={errors?.meridiem ? 'retirement-meridiem-error' : undefined} />
          </div>
          <FieldError id="retirement-hour-error" message={errors?.hour} />
          <FieldError id="retirement-minute-error" message={errors?.minute} />
          <FieldError id="retirement-meridiem-error" message={errors?.meridiem} />
        </fieldset>
        <label className="schedule-field">Week
          <SearchableSelect options={[]} value={schedule.week} onValueChange={(week) => onChange({ week })} ariaLabel="Week"
            clearLabel="Select day" errorId={errors?.week ? 'retirement-week-error' : undefined} />
          <FieldError id="retirement-week-error" message={errors?.week} />
        </label>
      </div>
    </div>
    <div className="step-footer"><button className="button button-light" onClick={onBack}>Back</button><button className="button button-primary" onClick={onNext}>Next: Mapping</button></div>
  </div>
}

function MappingNumber({ label, value, onChange, validate, minimum = 0, maximum = 2147483647 }: {
  label: string; value: string; onChange: (value: string) => void; validate: boolean; minimum?: number; maximum?: number
}) {
  const errorId = useId()
  const invalid = validate && (minimum > 0 || !!value.trim()) && !validWholeNumber(value, minimum, maximum)
  return <><input aria-label={label} value={value} inputMode="numeric" aria-invalid={invalid}
    aria-describedby={invalid ? errorId : undefined} onChange={(event) => onChange(event.target.value)} />
    <FieldError id={errorId} message={invalid ? `Enter a whole number from ${minimum} to ${maximum}.` : undefined} /></>
}

function MappingStep({ requiresDefault, includeHeader, rows, fixed, validate, onHeaderChange, onRowChange, onDelete, onAddRow, onOpenSettings, onBack, onNext }: {
  requiresDefault: (source: string) => boolean
  includeHeader: boolean
  rows: MappingRow[]
  fixed: boolean
  validate: boolean
  onHeaderChange: (checked: boolean) => void
  onRowChange: (id: number, patch: Partial<MappingRow>) => void
  onDelete: (id: number) => void
  onAddRow: (dataset: number) => void
  onOpenSettings: () => void
  onBack: () => void
  onNext: () => void
}) {
  const [collapsedDatasets, setCollapsedDatasets] = useState<number[]>([])
  const datasetPanelId = useId()
  const { values } = useContext(OptionsContext)
  const columnLabel = (column: string) => mappingLabel(column, values.mappingColumnLabels)
  const typeFor = (column: string) => mappingColumnType(columnLabel(column), values.mappingColumnTypes)
  const formatsFor = (type: string) => {
    const buckets = ['phone', 'email', 'ssn'].includes(type) ? [type, 'text', 'all'] : [type, 'all']
    // Left/right justification pads any value, so it stays selectable (and survives a column change) for numbers and dates too.
    const padding = (values.mappingFormatsByType.text ?? []).filter((code) => code === 'RA' || code === 'LA')
    return Array.from(new Set([...buckets.flatMap((bucket) => values.mappingFormatsByType[bucket] ?? []), ...padding]))
  }

  const toolbar = <>
      <div className="mapping-controls">
        <h3>Dataset Mapping</h3>
        <div className="mapping-header-actions">
          <label className="check-label" title="Adds the column names above the mapped records.">
            <input type="checkbox" checked={includeHeader} onChange={(event) => onHeaderChange(event.target.checked)} />Include Header Row
          </label>
          <button type="button" className="button button-primary" onClick={onOpenSettings}><Settings aria-hidden="true" size={18} />File Settings</button>
        </div>
      </div>
  </>
  return <div className="form-step mapping-step">
    {toolbar}
    <div className="mapping-scroll" role="region" aria-label="Dataset mapping rows" tabIndex={0}>
      {mappingDatasets(rows).map(({ number, rows: datasetRows }) => <section className="dataset-card" key={number} aria-label={`Dataset ${number}`}>
        <div className="dataset-card-heading"><h3><button type="button" className="dataset-toggle"
          aria-expanded={!collapsedDatasets.includes(number)} aria-controls={`${datasetPanelId}-${number}`}
          aria-label={`${collapsedDatasets.includes(number) ? 'Expand' : 'Collapse'} Dataset ${number}`}
          onClick={() => setCollapsedDatasets((current) => current.includes(number) ? current.filter((value) => value !== number) : [...current, number])}>
          <ChevronRight aria-hidden="true" size={18} />Dataset {number} <span>{datasetRows.length} fields</span>
        </button></h3>
          <button type="button" className="button button-light" onClick={() => {
            setCollapsedDatasets((current) => current.filter((value) => value !== number))
            onAddRow(number)
          }} aria-label={`Add row to Dataset ${number}`}><Plus aria-hidden="true" size={16} /> Add Row</button>
        </div>
      <div id={`${datasetPanelId}-${number}`} hidden={collapsedDatasets.includes(number)}>
      <TableViewport className="mapping-table-wrap" role="region" aria-label={`Dataset ${number} fields`} tabIndex={0}>
        <table className="mapping-table">
          <thead><tr>{['Field Name', 'Start Position', 'Length', 'Record Type', 'Default Value', 'Mapping Column', 'Format', 'Action'].map((heading) => <th scope="col" key={heading} className={heading === 'Start Position' || heading === 'Length' ? 'table-quantity' : undefined} title={heading === 'Start Position' ? 'FIXED format only. Zero-based: 0 is the first character of the line.' : undefined}>{heading}</th>)}</tr></thead>
          <tbody>{datasetRows.map((row) => {
            const index = rows.indexOf(row)
            const label = row.field || 'New'
            const fixedLengthRequired = fixed && !(includeHeader && ['H', 'HEADER'].includes(row.recordType.trim().toUpperCase()))
            const lengthLimits = mappingLengthLimits(row.format, fixedLengthRequired)
            const type = typeFor(row.mapping || row.field)
            const formats = formatsFor(type)
            const formatValue = formats.includes(row.format) ? row.format
              : formats.find((code) => values.mappingFormatLabels[code] === row.format) ?? row.format
            const needsDefault = requiresDefault(row.mapping.trim() || row.field.trim())
            const defaultError = needsDefault && !row.defaultValue && (validate || !!row.mapping)
            const defaultErrorId = `mapping-default-error-${row.id}`
            const changeSource = (patch: Pick<MappingRow, 'field'> | Pick<MappingRow, 'mapping'>) => {
              const next = { ...row, ...patch }
              const nextType = typeFor(next.mapping || next.field)
              const format = nextType !== type && !formatsFor(nextType).includes(formatValue) ? '' : row.format
              onRowChange(row.id, { ...patch, format })
            }
            return <tr key={row.id}>
              <td>
                <input aria-label={`Field Name ${index + 1}`} value={row.field}
                  aria-invalid={validate && !row.field.trim()}
                  aria-describedby={validate && !row.field.trim() ? `mapping-field-error-${row.id}` : undefined}
                  onChange={(event) => changeSource({ field: event.target.value })} />
                <FieldError id={`mapping-field-error-${row.id}`} message={validate && !row.field.trim() ? 'Enter a field name.' : undefined} />
              </td>
              <td className="table-quantity"><MappingNumber label={`${row.field} start position`} value={row.startPosition} validate={validate} onChange={(startPosition) => onRowChange(row.id, { startPosition })} /></td>
              <td className="table-quantity"><MappingNumber label={`${row.field} length`} value={row.length} validate={validate}
                minimum={lengthLimits.minimum} maximum={lengthLimits.maximum}
                onChange={(length) => onRowChange(row.id, { length })} /></td>
              <td><fieldset className="control-fieldset"><SearchableSelect options={['Header', 'Detail', 'Trailer']} value={row.recordType} onValueChange={(recordType) => onRowChange(row.id, { recordType })} ariaLabel={`${label} record type`} /></fieldset></td>
              <td>
                <input aria-label={`${row.field} default value`} value={row.defaultValue} aria-required={needsDefault}
                  aria-invalid={defaultError} aria-describedby={defaultError ? defaultErrorId : undefined}
                  onChange={(event) => onRowChange(row.id, { defaultValue: event.target.value })} />
                <FieldError id={defaultErrorId} message={defaultError ? 'Enter a default value for this payroll field.' : undefined} />
              </td>
              <td><fieldset className="control-fieldset"><SearchableSelect options={values.mappingColumns} value={columnLabel(row.mapping)} onValueChange={(mapping) => changeSource({ mapping })}
                ariaLabel={`${label} mapping column`} clearLabel="Same as Field Name" includeSavedOption={false} /></fieldset></td>
              <td><SearchableSelect options={formats} optionLabels={values.mappingFormatLabels}
                value={formatValue} onValueChange={(format) => onRowChange(row.id, { format })}
                ariaLabel={`${label} format`} clearLabel="No format" includeSavedOption={false} /></td>
              <td><button className="icon-button trash" onClick={() => onDelete(row.id)} aria-label={`Delete ${row.field} mapping`} title={`Delete ${row.field} mapping`}><ToolIcon name="trash" /></button></td>
            </tr>
          })}{!datasetRows.length && <tr><td colSpan={8}>
            {validate ? <span className="field-error" role="alert">Add at least one dataset mapping.</span> : 'No mappings added.'}
          </td></tr>}</tbody>
        </table>
      </TableViewport>
      </div>
      </section>)}
    </div>
    <div className="step-footer"><button className="button button-light" onClick={onBack}>Back</button><button className="button button-primary" onClick={onNext}>Next: Subscriptions</button></div>
  </div>
}

function SubscriptionsStep({
  reportSource, mergeFiles, subscriptions, error, saving, validate, onNext,
  onMergeChange, onClientChange, onCompanyChange, onEmailChange, onAdd, onDelete, onBack, onFinish,
}: {
  onNext?: () => void
  reportSource: ReportSource
  mergeFiles: boolean
  subscriptions: Subscription[]
  error: string
  saving: boolean
  validate: boolean
  onMergeChange: (checked: boolean) => void
  onClientChange: (id: number, client: string) => void
  onCompanyChange: (id: number, companyId: number) => void
  onEmailChange: (id: number, email: string, draft: string) => void
  onAdd: () => void
  onDelete: (id: number) => void
  onBack: () => void
  onFinish: () => void
}) {
  const { values } = useContext(OptionsContext)
  const payroll = reportSource === 'companyPayroll'
  const companyOptions = Object.entries(values.payrollCompanies).map(([id, name]) => `${id} - ${name}`)
  const clientCatalog = useClientCatalog(payroll)
  const clientOptions = clientCatalog.rows.map(({ id }) => String(id))
  const clientLabels = Object.fromEntries(clientCatalog.rows.map(({ id, label }) => [String(id), label]))

  return <div className="form-step subscriptions-step">
    <div className="subscription-toolbar">
      <label className="check-label" title="Combines each recipient's emailed attachments into one file. Generated report files are not changed."><input type="checkbox" checked={mergeFiles} onChange={(event) => onMergeChange(event.target.checked)} />Merge Files <small className="general-field-help">(emailed attachments only)</small></label>
      <button className="button button-primary" onClick={onAdd}><span className="button-icon"><ToolIcon name="plus" /></span>Add Row</button>
    </div>
    {error && <p className="dashboard-action-message" role="alert" data-save-error tabIndex={-1}><strong>The job was not saved.</strong> {error}</p>}
    <TableViewport className="subscription-table-wrap" role="region" aria-label="Subscriptions table" tabIndex={0}>
      <table className="subscription-table">
        <thead><tr><th scope="col">{payroll ? 'Payroll Company' : 'Clients'}</th><th scope="col">Mail</th><th scope="col">Action</th></tr></thead>
        <tbody>{subscriptions.map((subscription, index) => {
          const companyName = subscription.companyId === undefined ? undefined : values.payrollCompanies[subscription.companyId]
          return <tr key={subscription.id}>
            <td data-label={payroll ? 'Payroll Company' : 'Clients'}>{payroll ? <>
              <SearchableSelect options={companyOptions}
                value={companyName === undefined ? '' : `${subscription.companyId} - ${companyName}`}
                onValueChange={(value) => {
                  const companyId = parseClientId(value)
                  if (companyId !== null) onCompanyChange(subscription.id, companyId)
                }}
                ariaLabel={`Payroll company ${index + 1}`} searchPlaceholder="Search payroll companies…" placeholder="Select company" />
              {subscription.client && <small className="general-field-help">Select a payroll company to enable email for this row.</small>}
            </> : <SearchableSelect options={clientOptions} optionLabels={clientLabels} includeSavedOption={false}
              optionsLoading={clientCatalog.loading} optionsError={clientCatalog.error}
              value={String(parseClientId(subscription.client) ?? '')} onValueChange={(client) => onClientChange(subscription.id, client)}
              ariaLabel={`Client ${index + 1}`} allowCustom placeholder="Select client"
              searchPlaceholder="Search or enter a client ID…"
              canAddCustom={(value) => {
                const id = /^[0-9]+$/.test(value) ? parseClientId(value) : null
                return id !== null && !(String(id) in clientLabels)
              }} />}
            </td>
            <td data-label="Mail"><EmailTagsInput value={subscription.email} draft={subscription.emailDraft ?? ''} validate={validate}
              onChange={(email, draft) => onEmailChange(subscription.id, email, draft)} ariaLabel={`Email ${index + 1}`} /></td>
            <td data-label="Action"><button className="icon-button trash" onClick={() => onDelete(subscription.id)} aria-label={`Delete subscription ${index + 1}`}
              title={`Delete subscription ${index + 1}`}><ToolIcon name="trash" /></button></td>
          </tr>
        })}</tbody>
      </table>
    </TableViewport>
    <div className="step-footer"><button className="button button-light" onClick={onBack}>Back</button><button className="button button-primary" onClick={onNext ?? onFinish} disabled={saving} aria-busy={saving}>{saving ? 'Saving job…' : onNext ? 'Next: Wage Mappings' : 'Finish'}</button></div>
  </div>
}
function useClientCatalog(payroll = false) {
  const builder = useContext(BuilderContext)
  const [clientCatalog, setClientCatalog] = useState({ rows: [] as ClientOption[], loading: true, error: '' })
  useEffect(() => {
    if (payroll) return
    const controller = new AbortController()
    fetch(`${builder.api}/clients`, { signal: controller.signal, cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('Unable to load the client list.')
        return response.json() as Promise<ClientOption[]>
      })
      .then((rows) => {
        if (!controller.signal.aborted) setClientCatalog({ rows, loading: false, error: '' })
      })
      .catch(() => {
        if (!controller.signal.aborted) setClientCatalog({
          rows: [], loading: false, error: 'Unable to load the client list. You can still enter a client ID.',
        })
      })
    return () => controller.abort()
  }, [payroll, builder.api])
  return clientCatalog
}

function WageMappingsStep({ wageMappings, onWagesChange, subscriptions, error, saving, onBack, onFinish }: {
  wageMappings: WageMapping[]
  onWagesChange: (rows: WageMapping[]) => void
  subscriptions: Subscription[]
  error: string
  saving: boolean
  onBack: () => void
  onFinish: () => void
}) {
  const clientCatalog = useClientCatalog()
  const clientLabels = Object.fromEntries(clientCatalog.rows.map(({ id, label }) => [String(id), label]))
  return <div className="form-step subscriptions-step wage-mappings-step">
    {error && <p className="dashboard-action-message" role="alert" data-save-error tabIndex={-1}><strong>The job was not saved.</strong> {error}</p>}
    <PayrollSettings clientLabels={clientLabels} wageMappings={wageMappings} onWagesChange={onWagesChange} subscriptions={subscriptions} />
    <div className="step-footer"><button className="button button-light" onClick={onBack}>Back</button><button className="button button-primary" onClick={onFinish} disabled={saving} aria-busy={saving}>{saving ? 'Saving job…' : 'Finish'}</button></div>
  </div>
}

function PayrollSettings({ clientLabels, wageMappings, onWagesChange, subscriptions }: {
  clientLabels: Record<string, string>
  wageMappings: WageMapping[]
  onWagesChange: (rows: WageMapping[]) => void
  subscriptions: Subscription[]
}) {
  const clients = Array.from(new Set(subscriptions.map((row) => parseClientId(row.client)).filter((id): id is number => id !== null)))
  const change = (index: number, patch: Partial<WageMapping>) => onWagesChange(wageMappings.map((row, i) => i === index ? { ...row, ...patch } : row))
  return <div className="payroll-settings">
    <section className="settings-section" aria-labelledby="payroll-wages-title">
      <div className="settings-section-heading">
        <div><strong id="payroll-wages-title">Wage Mappings</strong></div>
        <button type="button" className="button button-primary" onClick={() => onWagesChange([...wageMappings, { clientId: clients[0] ?? 0, wageColumn: '', payCode: '', searchWord: '' }])}><Plus aria-hidden="true" size={16} /> Add Row</button>
      </div>
      {!clients.length && <p className="general-field-help">Add a client subscription to configure wage mappings.</p>}
      <TableViewport className="subscription-table-wrap" role="region" aria-label="Wage mapping rows" tabIndex={0}><table className="subscription-table payroll-wage-table">
        <thead><tr>{['Client', 'Wage Field', 'Earning Code', 'Search Term', 'Action'].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{wageMappings.map((row, index) => <PayrollWageRow key={index} row={row} index={index} clients={clients} clientLabels={clientLabels} onChange={(patch) => change(index, patch)} onDelete={() => onWagesChange(wageMappings.filter((_, i) => i !== index))} />)}
          {!wageMappings.length && <tr><td colSpan={5}>No wage mappings configured.</td></tr>}</tbody>
      </table></TableViewport>
    </section>
  </div>
}

function PayrollWageRow({ row, index, clients, clientLabels, onChange, onDelete }: {
  row: WageMapping
  index: number
  clients: number[]
  clientLabels: Record<string, string>
  onChange: (patch: Partial<WageMapping>) => void
  onDelete: () => void
}) {
  const builder = useContext(BuilderContext)
  const { values } = useContext(OptionsContext)
  const [codes, setCodes] = useState<Array<{ value: string; label: string }>>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    setCodes([])
    setError('')
    if (!row.clientId) { setLoading(false); return }
    const controller = new AbortController()
    setLoading(true)
    fetch(`${builder.api}/pay-codes?client_id=${row.clientId}`, { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to load earning codes.')
        return response.json() as Promise<Array<{ value: string; label: string }>>
      })
      .then((result) => { if (!controller.signal.aborted) setCodes(result) })
      .catch(() => { if (!controller.signal.aborted) setError('Unable to load earning codes.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [builder.api, row.clientId])
  const wages = values.wageColumns ?? []
  return <tr>
    <td data-label="Client"><SearchableSelect options={clients.map(String)} optionLabels={clientLabels} value={row.clientId ? String(row.clientId) : ''} placeholder="Select client" ariaLabel={`Wage client ${index + 1}`} onValueChange={(client) => onChange({ clientId: Number(client), payCode: '' })} /></td>
    <td data-label="Wage Field"><SearchableSelect options={wages.map((option) => option.value)} optionLabels={Object.fromEntries(wages.map((option) => [option.value, option.label]))} value={row.wageColumn} placeholder="Select wage field" ariaLabel={`Wage field ${index + 1}`} onValueChange={(wageColumn) => onChange({ wageColumn })} /></td>
    <td data-label="Earning Code"><SearchableSelect options={codes.map((option) => option.value)} optionLabels={Object.fromEntries(codes.map((option) => [option.value, option.label]))} value={row.payCode} optionsLoading={loading} optionsError={error} placeholder="Select earning code" ariaLabel={`Earning code ${index + 1}`} onValueChange={(payCode) => onChange({ payCode })} /></td>
    <td data-label="Search Term"><input value={row.searchWord} maxLength={50} aria-label={`Search term ${index + 1}`} onChange={(event) => onChange({ searchWord: event.target.value })} /></td>
    <td data-label="Action"><button type="button" className="icon-button trash" onClick={onDelete} aria-label={`Delete wage mapping ${index + 1}`}><Trash2 aria-hidden="true" /></button></td>
  </tr>
}

function FileSettingsModal({ reportSource, mappingRows, initialSorting, initialConditional, payrollGrouping, onSave, onClose }: {
  reportSource: ReportSource
  mappingRows: MappingRow[]
  initialSorting: SortingRow[]
  initialConditional: ConditionalRow[]
  payrollGrouping?: string[]
  onSave: (sortingOrder: SortingRow[], conditionalStatements: ConditionalRow[], grouping: string[]) => void
  onClose: () => void
}) {
  const { values } = useContext(OptionsContext)
  const { kind } = useContext(BuilderContext)
  const columnNames = new Map<string, string>()
  const mappedColumns = mappingRows.map((row) => mappingLabel(row.mapping.trim() || row.field.trim(), values.mappingColumnLabels))
  for (const name of [...mappedColumns, ...values.mappingColumns]) {
    if (kind === 'payroll-builder' && name.trim().toLowerCase() === 'default') continue
    if (name && !columnNames.has(name.toLowerCase())) columnNames.set(name.toLowerCase(), name)
  }
  const mappingColumns = reportSource === 'companyPayroll' ? values.payrollMappingColumns : Array.from(columnNames.values())
  const conditionType = (column: string): ConditionValueType => {
    const type = reportSource === 'companyPayroll'
      ? ({ 'pay date': 'date', 'employee count': 'number', 'net salary total': 'number' }[column.trim().toLowerCase()] ?? 'text')
      : mappingColumnType(column, values.mappingColumnTypes)
    return type === 'date' || type === 'number' ? type : 'text'
  }
  const isDateColumn = (column: string) => conditionType(column) === 'date'
  const [sortingRows, setSortingRows] = useState(() => initialSorting.map((row, index) => [row.orderBy || String(index + 1), mappingLabel(row.mappingColumn, values.mappingColumnLabels)]))
  const [conditionalRows, setConditionalRows] = useState(() => initialConditional.map((row) => [mappingLabel(row.mappingColumn, values.mappingColumnLabels), row.condition, row.value]))
  const [groupingRows, setGroupingRows] = useState(() => payrollGrouping ?? [])
  const [sortError, setSortError] = useState('')
  const dialog = useRef<HTMLElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  const saveRows = () => {
    const priorities = sortingRows.map(([orderBy, mappingColumn]) => ({ orderBy, mappingColumn }))
    const priorityError = sortingPriorityError(priorities)
    if (priorityError) {
      setSortError(priorityError)
      return
    }
    if (conditionalRows.some(([column, condition]) => !column.trim() || !values.comparisonOperators.includes(condition))) {
      setSortError('Choose a mapping column and comparison operator for each condition.')
      return
    }
    const invalidCondition = conditionalRows.find(([column, , value]) => conditionValueError(value, conditionType(column)))
    if (invalidCondition) {
      setSortError(conditionValueError(invalidCondition[2], conditionType(invalidCondition[0])))
      return
    }
    onSave(
      normalizeSortingPriorities(priorities),
      conditionalRows.map(([mappingColumn, condition, value]) => ({ mappingColumn, condition, value, valueType: conditionType(mappingColumn) })),
      groupingRows,
    )
  }

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    dialog.current?.focus()
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); return }
      if (event.key !== 'Tab' || !dialog.current) return
      const focusable = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]'))
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!dialog.current.contains(document.activeElement) || (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); previous?.focus() }
  }, [])

  return <div className="modal-backdrop" onClick={onClose}>
    <section className="settings-modal" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label="File Settings" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header">
        <h2>File Settings:</h2>
        <div>
          <button type="button" className="button button-light" onClick={onClose}>Cancel</button>
          <button type="button" className="button button-light" onClick={() => { setSortingRows([]); setConditionalRows([]); setGroupingRows([]); setSortError('') }}>Clear</button>
          <button type="button" className="button button-primary" onClick={saveRows}>Save &amp; Continue</button>
        </div>
      </div>
      <div className="settings-modal-body" tabIndex={0} role="region" aria-label="File Settings content">
      <p className="settings-save-help">Save &amp; Continue adds these settings to your form. Select Finish in {payrollGrouping !== undefined ? 'Wage Mappings' : 'Subscriptions'} to save the job.</p>
      {sortError && <p className="field-error" role="alert">{sortError}</p>}
      <fieldset className="control-fieldset"><SettingsTable
        title="Sorting Order:"
        description="Priority 1 is applied first, followed by 2, 3, and so on."
        columns={['Order By', 'Mapping Column', 'Action']}
        mappingColumns={mappingColumns}
        rows={sortingRows}
        onAdd={() => setSortingRows((rows) => {
          const nextPriority = rows.reduce((max, [priority]) => validWholeNumber(priority, 1) ? Math.max(max, Number(priority)) : max, 0) + 1
          if (nextPriority <= 2147483647) return [...rows, [String(nextPriority), '']]
          return [...rows, ['', '']].map(([, column], index) => [String(index + 1), column])
        })}
        onDelete={(index) => { setSortingRows((rows) => rows.filter((_, rowIndex) => rowIndex !== index)); setSortError('') }}
        onChange={(rowIndex, columnIndex, value) => {
          setSortingRows((rows) => rows.map((row, index) => index === rowIndex ? row.map((cell, cellIndex) => cellIndex === columnIndex ? value : cell) : row))
          setSortError('')
        }}
      />
      <SettingsTable
        title="Conditional Statements:"
        description="Add rules that control how records are processed."
        columns={['Mapping Column', 'Condition', 'Value', 'Action']}
        mappingColumns={mappingColumns}
        comparisonOperators={values.comparisonOperators}
        isDateColumn={isDateColumn}
        rows={conditionalRows}
        onAdd={() => setConditionalRows((rows) => [...rows, ['', '', '']])}
        onDelete={(index) => setConditionalRows((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}
        onChange={(rowIndex, columnIndex, value) => setConditionalRows((rows) => rows.map((row, index) => index === rowIndex ? row.map((cell, cellIndex) => cellIndex === columnIndex ? value : cell) : row))}
      /></fieldset>
      {payrollGrouping !== undefined && <section className="settings-section" aria-labelledby="payroll-grouping-title">
        <div className="settings-section-heading"><strong id="payroll-grouping-title">Grouping</strong></div>
        <div className="payroll-grouping-options">{(values.groupingOptions ?? []).map((option) => <label className="check-label" key={option.value}>
          <input type="checkbox" checked={groupingRows.includes(option.value)} onChange={(event) => setGroupingRows((selected) => event.target.checked ? [...selected, option.value] : selected.filter((value) => value !== option.value))} />{option.label}
        </label>)}</div>
      </section>}
      </div>
    </section>
  </div>
}

function SettingsTable({ title, description, columns, mappingColumns, comparisonOperators = [], isDateColumn, rows, onAdd, onDelete, onChange }: {
  title: string
  description: string
  columns: string[]
  mappingColumns: string[]
  comparisonOperators?: string[]
  isDateColumn?: (column: string) => boolean
  rows: string[][]
  onAdd: () => void
  onDelete: (index: number) => void
  onChange: (rowIndex: number, columnIndex: number, value: string) => void
}) {
  return <section className="settings-section">
    <div className="settings-section-heading">
      <div><strong>{title}</strong><span className="settings-section-description">{description}</span></div>
      <button type="button" className="button button-primary" onClick={onAdd}><span className="button-icon"><ToolIcon name="plus" /></span>Add</button>
    </div>
    <TableViewport className="settings-table-wrap" role="region" aria-label={`${title} rows`} tabIndex={0}><table className="settings-table">
      <thead><tr>{columns.map((column) => <th scope="col" key={column} className={column === 'Order By' ? 'table-quantity' : undefined}>{column}</th>)}</tr></thead>
      <tbody>{rows.length ? rows.map((row, rowIndex) => <tr key={rowIndex}>
        {columns.map((column, columnIndex) => {
          const label = `${title} ${column} ${rowIndex + 1}`
          const value = row[columnIndex] ?? ''
          const change = (nextValue: string) => onChange(rowIndex, columnIndex, nextValue)
          if (column === 'Action') return <td key={column}>
            <button type="button" className="icon-button trash" onClick={() => onDelete(rowIndex)} aria-label={`Delete ${title} row ${rowIndex + 1}`}><ToolIcon name="trash" /></button>
          </td>
          if (column === 'Order By') return <td key={column} className="table-quantity">
            <input type="number" min="1" max="2147483647" step="1" value={value}
              onChange={(event) => change(event.target.value)} aria-label={label} />
          </td>
          if (column === 'Mapping Column') return <td key={column}>
            <SearchableSelect options={mappingColumns} value={value} onValueChange={change} ariaLabel={label} clearLabel="Select a column" allowCustom />
          </td>
          if (column === 'Condition') return <td key={column}>
            <select value={value} onChange={(event) => change(event.target.value)} aria-label={label}>
              <option value="">Select operator</option>
              {value && !comparisonOperators.includes(value) && <option value={value} disabled>{value} (unsupported)</option>}
              {comparisonOperators.map((operator) => <option key={operator} value={operator}>{operator}</option>)}
            </select>
          </td>
          return <td key={column}>
            <input value={value} placeholder={isDateColumn?.(row[0]) ? 'YYYY-MM-DD' : 'Enter value'}
              onChange={(event) => change(event.target.value)} aria-label={label} />
          </td>
        })}
      </tr>) : <tr><td colSpan={columns.length} className="settings-empty">No items added yet.</td></tr>}</tbody>
    </table></TableViewport>
  </section>
}
