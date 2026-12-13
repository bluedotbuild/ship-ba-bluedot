/**
 * ChildProfile: lo que arma el wizard inicial (V2). Vive solo en memoria y nunca
 * incluye el nombre del niño o niña. "No sé" siempre es `{ status: 'unknown' }`.
 */
export type Known<T> = { status: 'known'; value: T } | { status: 'unknown' }
export const known = <T>(value: T): Known<T> => ({ status: 'known', value })
export const unknown = <T>(): Known<T> => ({ status: 'unknown' })

export type ChildProfile = {
  age_months: Known<number>
  age_days?: number
  height_cm: Known<number>
  weight_kg: Known<number> & { measured?: 'recent' | 'older' | 'unknown' }
  vaccines: Known<'complete' | 'partial' | 'none'>
  chronic_meds: Known<boolean>
  chronic_meds_text?: string
  hospitalizations: Known<'none' | 'birth_only' | 'yes'>
  hosp_text?: string
  surgeries: Known<boolean>
  surgery_text?: string
  last_checkup: Known<'lt_3m' | '3_12m' | 'gt_12m' | 'never'>
  checkup_ok: Known<'all_ok' | 'told_something'>
  checkup_text?: string
  self_reported_healthy: Known<'healthy' | 'has_condition'>
  /** Calculadas por código (computeConsistencyFlags), nunca por un LLM. */
  consistency_flags: string[]
}
