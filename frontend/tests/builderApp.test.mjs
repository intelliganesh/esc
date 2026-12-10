import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const cacheDir = await mkdtemp(join(tmpdir(), 'ecs-builder-ui-test-'))
const vite = await createServer({
  configFile: false, cacheDir, plugins: [react()],
  server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom',
})
const { default: App, SaveConfirmation } = await vite.ssrLoadModule('/src/App.tsx')
const { EmployeeBenefitsResults } = await vite.ssrLoadModule('/src/BenefitsReconcile.tsx')
const { premiumLoadMessage } = await vite.ssrLoadModule('/src/BenefitsProcessScreen.tsx')
const { canonicalPathname } = await vite.ssrLoadModule('/src/routing.tsx')
const { selectMenuLayout } = await vite.ssrLoadModule('/src/selectLayout.ts')
after(async () => { await vite.close(); await rm(cacheDir, { recursive: true, force: true }) })

function render(path, drafts = {}, width = 1400, sidebarPreference = null) {
  const previousWindow = globalThis.window
  const previousStorage = globalThis.sessionStorage
  const previousFetch = globalThis.fetch
  globalThis.window = {
    innerWidth: width,
    matchMedia: (query) => ({ matches: width <= Number(query.match(/\d+/)?.[0]) }),
    localStorage: { getItem: () => sidebarPreference },
  }
  globalThis.sessionStorage = { getItem: (key) => drafts[key] ? JSON.stringify(drafts[key]) : null }
  globalThis.fetch = () => { throw new Error('Live API access prohibited in UI tests') }
  try {
    return renderToString(React.createElement(MemoryRouter, { initialEntries: [path] },
      React.createElement(App, { userEmail: 'fixture@example.invalid' })))
  } finally {
    globalThis.window = previousWindow
    globalThis.sessionStorage = previousStorage
    globalThis.fetch = previousFetch
  }
}

const draft = (name, mode = 'add') => ({
  mode, jobId: mode === 'edit' ? 987654 : null, enable: false,
  fileName: name, fileFormat: 'CSV', description: '', outputFileNameFormat: 'FILE_NAME',
  reportSource: 'csv', storeResultsToTable: false, selectedFile: '',
  schedule: { startDate: '', buildFrequency: '', hour: '', minute: '', meridiem: '', week: '' },
  includeHeader: true, mappingRows: [{ id: 1, field: 'Wages', mapping: 'earnings',
    dataSetNo: 1, colSeqNo: 1, startPosition: '0', length: '0', recordType: 'Detail', defaultValue: '', format: '' }],
  mergeFiles: false, subscriptions: [{ id: 2, client: '204', email: 'fixture@example.invalid' }],
  fileSettings: { sortingOrder: [], conditionalStatements: [] },
  wageMappings: [{ clientId: 204, wageColumn: 'OTW', payCode: 'OT', searchWord: '' }],
  grouping: [], queryLocked: mode === 'edit',
})

test('path normalization removes only trailing separators and keeps root and route parameters', () => {
  for (const [input, expected] of [
    ['/', '/'],
    ['/process-validator', '/process-validator'],
    ['/process-validator/', '/process-validator'],
    ['/process-validator/audit-cases/edit/42///', '/process-validator/audit-cases/edit/42'],
    ['/payroll-builder/jobs/edit/wage-mappings/', '/payroll-builder/jobs/edit/wage-mappings'],
    ['/route/a%2Fb/', '/route/a%2Fb'],
    ['/route//segment/', '/route//segment'],
  ]) {
    assert.equal(canonicalPathname(input), expected)
    assert.equal(canonicalPathname(expected), expected)
  }
})

test('select positioning uses the space available when both sides are short', () => {
  const viewport = { left: 30, top: 50, right: 350, bottom: 263 }
  const menu = selectMenuLayout({ left: 280, top: 155, right: 350, bottom: 201 }, viewport)
  assert.equal(menu.alignBottom, 150)
  assert.equal(menu.maxHeight, 92)
  assert.equal(menu.top, 58)
  assert.equal(menu.left, 38)
  assert.equal(menu.width, 304)
})

test('select positioning leaves a gap below an anchor near the top edge', () => {
  const menu = selectMenuLayout(
    { left: 6, top: 4, right: 220, bottom: 50 },
    { left: 0, top: 0, right: 320, bottom: 568 },
  )
  assert.deepEqual(menu, { left: 8, width: 304, maxHeight: 270, top: 55, alignBottom: undefined })
})

test('payroll navigation opens its dashboard with the same job controls', () => {
  const html = render('/payroll-builder')
  assert.match(html, /<h1[^>]*>Payroll Builder<\/h1>/)
  assert.match(html, /Payroll Builder<!-- --> scheduled jobs/)
  assert.match(html, />Active Jobs</)
  assert.match(html, />Disabled Jobs</)
  assert.match(html, />Add</)
  assert.match(html, />Edit</)
  assert.doesNotMatch(html, /mapped_payroll_columns_HDT.xlsx/)
  assert.match(html, /<button[^>]*>Template/)
  assert.doesNotMatch(html, /blank-page/)
})

test('retirement dashboard remains available separately', () => {
  const html = render('/retirement-builder')
  assert.match(html, /<h1[^>]*>Retirement Builder<\/h1>/)
  assert.match(html, /href="\/mapped_payroll_columns_HDT.xlsx"/)
  assert.doesNotMatch(html, /id="payroll-wages-title"/)
})

test('responsive navigation preserves names, active builder, and desktop preferences', () => {
  for (const [path, label] of [['/payroll-builder', 'Payroll Builder'], ['/retirement-builder', 'Retirement Builder']]) {
    const mobile = render(path, {}, 390)
    assert.match(mobile, /aria-label="Open navigation"[^>]*aria-expanded="false"/)
    assert.match(mobile, /class="esc-nav-frame" hidden=""/)
    assert.match(mobile, new RegExp(`aria-label="${label}" aria-current="page"`))
    assert.match(mobile, /aria-label="Benefits" aria-expanded="false"/)

    const compact = render(path, {}, 1000)
    assert.match(compact, /esc-shell-compact/)
    assert.doesNotMatch(compact, /esc-nav-children/)
    assert.match(render(path, {}, 1440, 'compact'), /esc-shell-compact/)
    assert.doesNotMatch(render(path, {}, 1000, 'expanded'), /esc-shell-compact/)
  }
})

test('utility deep links expand the active group and label its page in the breadcrumb', () => {
  const html = render('/prism/manual-checks')
  assert.match(html, /<h1[^>]*>Manual Check Files<\/h1>/)
  assert.match(html, /aria-label="Prism" aria-expanded="true"/)
  assert.match(html, /aria-label="Mass Mutual Files" aria-expanded="false"/)
  assert.match(html, /aria-current="page"[^>]*>.*?Manual Checks<\/a>/)
  assert.match(html, /aria-label="Breadcrumb".*?<span>Prism<\/span>.*?aria-current="page">Manual Checks<\/span>/)
})

test('breadcrumbs identify every grouped destination and omit standalone trails', () => {
  const grouped = [
    ['/benefits/reconcile', 'Benefits', 'Reconcile'],
    ['/benefits/carry-forward', 'Benefits', 'Process Carry Forward'],
    ['/benefits/premium-load', 'Benefits', 'Premium Load'],
    ['/mass-mutual-files/upload', 'Mass Mutual Files', 'Upload File'],
    ['/prism/manual-checks', 'Prism', 'Manual Checks'],
    ['/prism/load', 'Prism', 'Prism Load'],
    ['/services', 'Services', 'F941sr Load'],
  ]
  for (const [path, ancestor, current] of grouped) {
    const trail = render(path).match(/<nav[^>]*aria-label="Breadcrumb">.*?<\/nav>/)?.[0] ?? ''
    assert.ok(trail.includes(`<span>${ancestor}</span>`), path)
    assert.ok(trail.includes(`aria-current="page">${current}</span>`), path)
    assert.equal(trail.match(/aria-current="page"/g)?.length, 1, path)
    assert.doesNotMatch(trail, /<a\s/)
  }

  for (const path of ['/retirement-builder', '/payroll-builder', '/process-validator', '/swipe-clock', '/nys-45', '/reports', '/jobs/new/unknown', '/jobs/new/wage-mappings']) {
    assert.doesNotMatch(render(path), /aria-label="Breadcrumb"/, path)
  }
})

test('workflow breadcrumbs link to the matching list and keep wizard step semantics separate', () => {
  const workflows = [
    ['/process-validator/audit-cases/new', '/process-validator', 'Add Audit Case', {}],
    ['/process-validator/audit-cases/edit/42', '/process-validator', 'Edit Audit Case', {}],
  ]
  for (const [module, prefix] of [['retirement-builder', ''], ['payroll-builder', '/payroll-builder']]) {
    const steps = ['/schedule', '/mapping', '/subscriptions']
    if (prefix) steps.push('/wage-mappings')
    for (const [mode, route, title, general] of [['add', 'new', 'Add New Job', ''], ['edit', 'edit', 'Edit Job', '/general']]) {
      for (const step of [general, ...steps]) {
        workflows.push([`${prefix}/jobs/${route}${step}`, `/${module}`, title, {
          [`ecs-${module}-draft`]: draft('Breadcrumb fixture', mode),
        }])
      }
    }
  }
  for (const [path, list, current, drafts] of workflows) {
    const html = render(path, drafts)
    const trail = html.match(/<nav[^>]*aria-label="Breadcrumb">.*?<\/nav>/)?.[0] ?? ''
    assert.match(trail, /<ol role="list">/)
    assert.equal(trail.match(/<li role="listitem">/g)?.length, 2, path)
    assert.ok(trail.includes(`href="${list}"`), path)
    assert.ok(trail.includes(`aria-current="page">${current}</span>`), path)
    assert.doesNotMatch(trail, /aria-current="step"/)
    if (path.includes('/jobs/')) assert.match(html, /aria-label="Job setup steps".*?aria-current="step"/)
  }
})

test('Employee Benefits renders the displayed columns and totals from the result payload', () => {
  const html = renderToString(React.createElement(EmployeeBenefitsResults, {
    Select: ({ options, optionLabels, ariaLabel, disabledOptions }) => React.createElement('select', { 'aria-label': ariaLabel },
      options.map((option) => React.createElement('option', { key: option, disabled: disabledOptions.includes(option) }, optionLabels[option]))),
    filters: { clientId: '1', employeeId: 'FIX-01', year: 2026, benefitType: 'DEMO' },
    years: [2026],
    writeBlockedReason: null,
    onReload: async () => {},
    onCancel: () => {},
    actionOptions: [
      { value: 'NC', label: 'Select', enabled: true },
      { value: 'W', label: 'Write Off', enabled: true },
      { value: 'R', label: 'Refund', enabled: true },
      { value: 'P', label: 'Process', enabled: true },
      { value: 'A', label: 'Premium Adjust', enabled: true },
      { value: 'CF', label: 'Carry Forward', enabled: true },
    ],
    results: {
      columns: ['PREM_PEO_AMT', 'NET_AMT', 'EE_ID', 'BEN_PLAN_ID', 'BEN_MONTH', 'ID'],
      rows: [['0.10', '-0.01', 'FIX-01', 'DEMO-PLAN', 'May', 1], ['0.20', '-0.02', 'FIX-01', 'DEMO-PLAN', 'April', 2]],
    },
  }))
  assert.match(html, /<h2[^>]*>Employee Benefits<\/h2>/)
  assert.match(html, /<td>May<\/td><td>FIX-01<\/td><td><\/td><td>DEMO-PLAN<\/td>/)
  assert.match(html, /<tfoot><tr><th scope="row" colSpan="7">Total<\/th>.*?>0\.30<\/td>.*?>-0\.03<\/td>.*?<\/tfoot>/)
  assert.match(html, /<option>Carry Forward<\/option>/)
  assert.match(html, /<option>Write Off<\/option><option>Refund<\/option><option>Process<\/option><option>Premium Adjust<\/option>/)
  assert.match(html, /<button[^>]*disabled=""[^>]*>Save<\/button>/)
  assert.match(html, /<button(?=[^>]*>Cancel<\/button>)(?![^>]*disabled)[^>]*>/)
})

test('an empty Benefits search keeps the table headings and five zero totals', () => {
  const html = renderToString(React.createElement(EmployeeBenefitsResults, {
    Select: () => null,
    filters: { clientId: '1', employeeId: 'FIX-01', year: 2025, benefitType: 'D' },
    years: [2025],
    results: { columns: [], rows: [] },
    writeBlockedReason: null,
    onReload: async () => {},
    onCancel: () => {},
    actionOptions: [],
  }))
  assert.match(html, /<th scope="col">Year<\/th>/)
  assert.match(html, /<th scope="col">Actions<\/th>/)
  assert.equal(html.match(/>0\.00<\/td>/g)?.length, 5)
  assert.match(html, /No matching reconciliation records\./)
  assert.match(html, /<button[^>]*>Add<\/button>/)
  assert.doesNotMatch(html, /<button[^>]*>Save<\/button>/)
})

test('stale Reconciliation results identify applied filters and prevent row edits', () => {
  const html = renderToString(React.createElement(EmployeeBenefitsResults, {
    Select: () => React.createElement('select'),
    filters: { clientId: '1', employeeId: 'FIX-01', year: 2025, benefitType: 'D' },
    filtersStale: true,
    benefitLabel: 'Long Term Disability',
    results: { columns: ['ID', 'PREM_PEO_AMT'], rows: [[1, '25.00']] },
    years: [2025],
    writeBlockedReason: null,
    onReload: async () => {},
    onCancel: () => {},
    actionOptions: [{ value: 'NC', label: 'Select', enabled: true }],
  }))
  assert.match(html.replaceAll('<!-- -->', ''), /client 1, employee FIX-01, 2025, Long Term Disability/)
  assert.match(html, /<button[^>]*disabled=""[^>]*>Add<\/button>/)
  assert.doesNotMatch(html, /<input|<select/)
})

test('Premium Load distinguishes zero, verified inserts, and unknown changes', () => {
  assert.match(premiumLoadMessage(0), /No premium rows were added/)
  assert.equal(premiumLoadMessage(1), 'Premium Load added 1 row.')
  assert.equal(premiumLoadMessage(3), 'Premium Load added 3 rows.')
  assert.match(premiumLoadMessage(null), /verify any changes/)
  assert.match(premiumLoadMessage(undefined), /verify any changes/)
})

test('Benefits process cards start with the named form content instead of repeating the page heading', () => {
  for (const [path, title, action] of [
    ['/benefits/carry-forward', 'Process Carry Forward', 'Submit'],
    ['/benefits/premium-load', 'Premium Load', 'Load'],
  ]) {
    const html = render(path)
    assert.equal(html.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1], title, path)
    assert.ok(html.includes(`class="wizard-card benefits-process-card" aria-label="${title}"><form`), path)
    assert.doesNotMatch(html, /class="card-heading"/, path)
    assert.ok(html.includes(`>${action}</button>`), path)
    if (path.endsWith('carry-forward')) assert.match(html, /procedure ignores this amount/)
  }
})

test('save confirmation announces success, escapes job text and provides a named dismissal', () => {
  const html = renderToString(React.createElement(SaveConfirmation, {
    message: 'Job <script>example</script> was updated successfully.', onDismiss: () => {},
  }))
  assert.match(html, /role="status" aria-atomic="true"/)
  assert.match(html, /Job saved/)
  assert.match(html, /&lt;script&gt;example&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<script>/)
  assert.match(html, /aria-label="Dismiss save confirmation"/)
})

test('wizard buttons name the next step without the removed finish guidance', () => {
  const drafts = { 'ecs-payroll-builder-draft': draft('Payroll fixture') }
  assert.match(render('/payroll-builder/jobs/new', drafts), /Next: Schedule/)
  assert.match(render('/payroll-builder/jobs/new/mapping', drafts), /Next: Subscriptions/)
  assert.match(render('/payroll-builder/jobs/new/subscriptions', drafts), /Next: Wage Mappings/)
  assert.match(render('/payroll-builder/jobs/new/wage-mappings', drafts), />Finish</)
  assert.doesNotMatch(render('/payroll-builder/jobs/new/wage-mappings', drafts), /Review your wage mappings/)
})

test('payroll add wizard uses its own draft and general screen', () => {
  const html = render('/payroll-builder/jobs/new', {
    'ecs-payroll-builder-draft': draft('Payroll fixture'),
    'ecs-retirement-builder-draft': draft('Retirement fixture'),
  })
  assert.match(html, /value="Payroll fixture"/)
  assert.doesNotMatch(html, /value="Retirement fixture"/)
  assert.match(html, /Add New Job/)
  assert.match(html, /Output File Name Format/)
})

test('payroll wage mappings move to step five for new and existing jobs', () => {
  for (const mode of ['add', 'edit']) {
  const path = mode === 'edit' ? 'edit' : 'new'
  const drafts = { 'ecs-payroll-builder-draft': draft('Payroll fixture', mode) }
  const subscriptions = render(`/payroll-builder/jobs/${path}/subscriptions`, drafts)
  assert.doesNotMatch(subscriptions, /id="payroll-wages-title"/)
  assert.match(subscriptions, /Next: Wage Mappings/)
  assert.doesNotMatch(subscriptions, />Finish</)
  const html = render(`/payroll-builder/jobs/${path}/wage-mappings`, drafts)
  assert.match(html, /aria-label="Step 5: Wage Mappings" aria-current="step"/)
  assert.match(html, /id="payroll-wages-title"/)
  assert.doesNotMatch(html, /id="payroll-grouping-title"/)
  assert.match(html, /aria-label="Earning code 1"/)
  assert.match(html, /aria-label="Wage field 1"/)
  assert.match(html, />Finish</)
  assert.match(html, />OT</)
  }
})

test('retirement subscriptions remain the fourth and final step', () => {
  const html = render('/jobs/new/subscriptions', { 'ecs-retirement-builder-draft': draft('Retirement fixture') })
  assert.doesNotMatch(html, /Step 5:/)
  assert.match(html, />Finish</)
})

test('existing payroll mapping controls remain editable even with an old locked draft', () => {
  const html = render('/payroll-builder/jobs/edit/mapping', { 'ecs-payroll-builder-draft': draft('Payroll fixture', 'edit') })
  assert.match(html, /Edit Job/)
  assert.doesNotMatch(html, /fieldset disabled="" class="control-fieldset"/)
  assert.doesNotMatch(html, /disabled=""[^>]*aria-label="Delete Wages mapping"/)
  assert.match(html, />Add Dataset</)
})

test('Process Validator listing has four business columns while loading', () => {
  const html = render('/process-validator')
  assert.match(html, /<h1[^>]*>Process Validator<\/h1>/)
  assert.match(html, /aria-label="Process Validator"[^>]*aria-current="page"/)
  assert.match(html, /Loading Audit Cases/)
  const headers = html.match(/<thead>(.*?)<\/thead>/s)[1]
  assert.equal((headers.match(/<th /g) ?? []).length, 5)
  for (const label of ['Audit Name', 'Mail Subject', 'Frequency', 'Status']) assert.ok(headers.includes(label))
  assert.doesNotMatch(headers, /Actions/)
  for (const button of ['Edit', 'Run']) assert.match(html, new RegExp(`disabled=""[^>]*>${button}</button>`))
  assert.doesNotMatch(html, /Active Jobs|Template|Step 1:/)
})

test('Process Validator Add and Edit layouts show nine fields while loading', () => {
  for (const [path, title] of [['new', 'Add Audit Case'], ['edit', 'Edit Audit Case']]) {
    const html = render(`/process-validator/audit-cases/${path}`)
    assert.ok(html.includes(title))
    for (const field of ['auditName', 'description', 'emailSubject', 'emailBody', 'sqlKey', 'sqlStatement']) assert.ok(html.includes(`name="${field}"`))
    for (const label of ['Frequency', 'To email address', 'CC email address']) assert.ok(html.includes(`aria-label="${label}"`))
    assert.match(html, /Use numbered placeholders such as #3/)
    assert.match(html, /disabled="" aria-busy="false">Save/)
    assert.doesNotMatch(html, /Build Frequency|Execution Time|Timezone|History/)
  }
})
