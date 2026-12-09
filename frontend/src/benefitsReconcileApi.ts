export type ReconcileFilters = {
  clientId: string
  employeeId: string
  year: number
  benefitType: string
}

export type ReconcileOptions = {
  years: number[]
  benefitTypes: BenefitOption[]
}

export type BenefitOption = { value: string; label: string | null }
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
  const result = await benefitsRequest<{ status: 'completed' }>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, fallback)
  if (result?.status !== 'completed') throw new Error(fallback)
}

export function submitCarryForward(payload: CarryForwardInput) {
  return submitBenefitsOperation('/carry-forward', payload, 'Carry Forward did not confirm completion.')
}

export function submitPremiumLoad(payload: PremiumLoadInput) {
  return submitBenefitsOperation('/premium-load', payload, 'Premium Load did not confirm completion.')
}
