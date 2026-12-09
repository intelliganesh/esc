import { matchPath } from 'react-router-dom'

export const paths = {
  benefits: '/benefits',
  reconcile: '/benefits/reconcile',
  carryForward: '/benefits/carry-forward',
  premiumLoad: '/benefits/premium-load',
  massMutual: '/mass-mutual-files',
  massMutualUpload: '/mass-mutual-files/upload',
  validator: '/process-validator',
  retirement: '/retirement-builder',
  prism: '/prism',
  manualChecks: '/prism/manual-checks',
  prismLoad: '/prism/load',
  services: '/services',
  swipeClock: '/swipe-clock',
  payroll: '/payroll-builder',
  nys45: '/nys-45',
  reports: '/reports',
} as const

export type BuilderScreen = 'dashboard' | 'general' | 'schedule' | 'mapping' | 'subscriptions' | 'wage-mappings' | 'placeholder'
export const retirementAddPaths: Record<BuilderScreen, string> = { dashboard: paths.retirement, general: '/jobs/new', schedule: '/jobs/new/schedule', mapping: '/jobs/new/mapping', subscriptions: '/jobs/new/subscriptions', 'wage-mappings': '/jobs/new/wage-mappings', placeholder: '/placeholder' }
export const retirementEditPaths: Record<BuilderScreen, string> = { dashboard: paths.retirement, general: '/jobs/edit/general', schedule: '/jobs/edit/schedule', mapping: '/jobs/edit/mapping', subscriptions: '/jobs/edit/subscriptions', 'wage-mappings': '/jobs/edit/wage-mappings', placeholder: '/placeholder' }

export type MenuIconName = 'edit' | 'file' | 'copy' | 'circle'
type Destination = { path: string; label: string; icon: MenuIconName }
export type NavigationModule = Destination & {
  children?: Destination[]
  routePrefixes?: string[]
  breadcrumbLabel?: string
}

export const navigation: NavigationModule[] = [
  { path: paths.benefits, label: 'Benefits', icon: 'edit', children: [
    { path: paths.reconcile, label: 'Reconcile', icon: 'circle' },
    { path: paths.carryForward, label: 'Process Carry Forward', icon: 'circle' },
    { path: paths.premiumLoad, label: 'Premium Load', icon: 'circle' },
  ] },
  { path: paths.massMutual, label: 'Mass Mutual Files', icon: 'file', children: [
    { path: paths.massMutualUpload, label: 'Upload File', icon: 'circle' },
  ] },
  { path: paths.validator, label: 'Process Validator', icon: 'copy', routePrefixes: [paths.validator] },
  { path: paths.retirement, label: 'Retirement Builder', icon: 'copy', routePrefixes: ['/jobs'] },
  { path: paths.prism, label: 'Prism', icon: 'edit', children: [
    { path: paths.manualChecks, label: 'Manual Checks', icon: 'copy' },
    { path: paths.prismLoad, label: 'Prism Load', icon: 'copy' },
  ] },
  { path: paths.services, label: 'Services', icon: 'copy', breadcrumbLabel: 'F941sr Load' },
  { path: paths.swipeClock, label: 'Swipe Clock', icon: 'copy' },
  { path: paths.payroll, label: 'Payroll Builder', icon: 'copy', routePrefixes: [paths.payroll] },
  { path: paths.nys45, label: 'NYS-45', icon: 'copy' },
  { path: paths.reports, label: 'Reports', icon: 'copy' },
]

export function matchNavigation(pathname: string) {
  const module = navigation.find((item) => item.path === pathname ||
    item.children?.some((child) => child.path === pathname) ||
    item.routePrefixes?.some((prefix) => pathname.startsWith(prefix + '/')))
  return { module, child: module?.children?.find((item) => item.path === pathname) }
}

export function navigationLabel(path: string) {
  const { module, child } = matchNavigation(path)
  return child?.label ?? module?.label ?? ''
}

// The sidebar supplies labels for grouped destinations. Standalone routes omit
// the trail unless they declare a distinct current-screen label or workflow.
const builderWorkflowRoutes = [
  { routes: retirementAddPaths, currentLabel: 'Add New Job' },
  { routes: retirementEditPaths, currentLabel: 'Edit Job' },
].flatMap(({ routes, currentLabel }) => {
  const { dashboard: _dashboard, placeholder: _placeholder, 'wage-mappings': wageMappings, ...commonSteps } = routes
  const commonPaths = Object.values(commonSteps)
  return [
    { ancestorPath: paths.retirement, currentLabel, patterns: commonPaths },
    { ancestorPath: paths.payroll, currentLabel, patterns: [...commonPaths, wageMappings].map((path) => paths.payroll + path) },
  ]
})

const workflowBreadcrumbs = [
  ...builderWorkflowRoutes,
  { ancestorPath: paths.validator, currentLabel: 'Add Audit Case', patterns: [`${paths.validator}/audit-cases/new`] },
  { ancestorPath: paths.validator, currentLabel: 'Edit Audit Case', patterns: [`${paths.validator}/audit-cases/edit/:id`] },
]

export function breadcrumbForRoute(pathname: string, { module, child } = matchNavigation(pathname)) {
  if (!module) return undefined

  const workflow = workflowBreadcrumbs.find(({ ancestorPath, patterns }) => ancestorPath === module.path &&
    patterns.some((pattern) => pattern.includes(':') ? matchPath({ path: pattern, caseSensitive: true }, pathname) : pattern === pathname))
  const currentLabel = workflow?.currentLabel ?? child?.label ?? module.breadcrumbLabel
  if (!currentLabel) return undefined

  return { ancestorLabel: module.label, ancestorPath: workflow?.ancestorPath, currentLabel }
}
