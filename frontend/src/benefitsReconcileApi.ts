export type ReconcileFilters = {
  clientId: string
  employeeId: string
  year: number
  benefitType: string
}

export type ReconcileOptions = {
  years: number[]
  benefitTypes: BenefitOption[]
  writeBlockedReason?: string | null
  actions?: ReconcileActionOption[]
}

export type BenefitOption = { value: string; label: string | null }
export type ReconcileActionOption = { value: string; label: string; enabled: boolean }
export type ReconcilePlan = { planId: string; label: string; planType: string | null; payeeId: string | null }
export type ReconcileEdit = {
  id: number
  premium: string | null
  adjustment: string | null
  originalPremium: string | null
  originalAdjustment: string | null
  action?: string
  originalAction?: string | null
}
export type ReconcileAdd = {
  year: number
  month: number
  plan: Omit<ReconcilePlan, 'label'>
  premium: string
}

type WriteAvailability = { writeBlockedReason: string | null }
export type CarryForwardOptions = ReconcileOptions & WriteAvailability
export type PremiumLoadOptions = { years: number[]; months: BenefitOption[] } & WriteAvailability

type CarryForwardInput = { year: number; planCategory: string; thresholdAmount: string }
type PremiumLoadInput = { year: number; month: number; planType: string; overrideData: boolean }

export type ReconcileResults = {
  columns: string[]
  rows: (string | number | boolean | null)[][]
}

async function benefitsRequest<T>(path: string, options: RequestInit, fallback: string): Promise<T> {
  const response = await fetch(`/api/v1/benefits${path}`, { ...options, cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === 'string' ? body.detail : fallback)
  }
  return response.json()
}

export function loadReconcileOptions(signal: AbortSignal) {
  return benefitsRequest<ReconcileOptions>('/reconcile/options', { signal }, 'Unable to load search options.')
}

export function searchReconciliation(filters: ReconcileFilters, signal: AbortSignal) {
  return benefitsRequest<ReconcileResults>('/reconcile/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(filters),
    signal,
  }, 'Unable to search Benefits Reconciliation records.')
}

export function loadReconciliationPlans(filters: ReconcileFilters, signal: AbortSignal) {
  return benefitsRequest<ReconcilePlan[]>('/reconcile/plans', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(filters), signal,
  }, 'Unable to load client benefit plans.')
}

export function saveReconciliationRows(filters: ReconcileFilters, rows: ReconcileEdit[]) {
  return benefitsRequest<{ status: 'completed' }>('/reconcile/rows', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...filters, rows }),
  }, 'Unable to save the benefit rows.')
}

export function addReconciliationRows(filters: ReconcileFilters, rows: ReconcileAdd[]) {
  return benefitsRequest<{ status: 'completed' }>('/reconcile/rows', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...filters, rows }),
  }, 'Unable to add the benefit row.')
}

export function loadCarryForwardOptions(signal: AbortSignal) {
  return benefitsRequest<CarryForwardOptions>('/carry-forward/options', { signal }, 'Unable to load Process Carry Forward options.')
}

export function loadPremiumOptions(signal: AbortSignal) {
  return benefitsRequest<PremiumLoadOptions>('/premium-load/options', { signal }, 'Unable to load Premium Load options.')
}

export function loadPremiumPlanTypes(year: string, month: string, override: boolean, signal: AbortSignal) {
  const query = new URLSearchParams({ year, month, override: String(override) })
  return benefitsRequest<BenefitOption[]>(`/premium-load/plan-types?${query}`, { signal }, 'Unable to load plan types.')
}

async function submitBenefitsOperation(path: string, payload: CarryForwardInput | PremiumLoadInput, fallback: string) {
  const result = await benefitsRequest<{ status: 'completed'; affectedRows?: number | null }>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, fallback)
  if (result?.status !== 'completed') throw new Error(fallback)
  return result
}

export function submitCarryForward(payload: CarryForwardInput) {
  return submitBenefitsOperation('/carry-forward', payload, 'Carry Forward did not confirm completion.')
}

export function submitPremiumLoad(payload: PremiumLoadInput) {
  return submitBenefitsOperation('/premium-load', payload, 'Premium Load did not confirm completion.')
}
