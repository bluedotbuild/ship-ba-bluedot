import type { ChildProfile } from '../contract/profile'

export const FLAG_IDS = ['reported_healthy_but_has_history', 'weight_stale', 'vaccines_incomplete_or_unknown'] as const
export type FlagId = (typeof FLAG_IDS)[number]

type ProfileWithoutFlags = Omit<ChildProfile, 'consistency_flags'>

/**
 * Banderas de consistencia: función pura, calculada por código (nunca por un LLM).
 * No son criterios clínicos: solo marcan datos que conviene revisar o confirmar.
 */
export function computeConsistencyFlags(p: ProfileWithoutFlags): FlagId[] {
  const flags: FlagId[] = []

  const isKnown = <T>(k: { status: string; value?: T }, v: T): boolean => k.status === 'known' && k.value === v

  const hasHistory =
    isKnown(p.chronic_meds, true) ||
    isKnown(p.hospitalizations, 'yes') ||
    isKnown(p.surgeries, true) ||
    isKnown(p.checkup_ok, 'told_something')
  if (isKnown(p.self_reported_healthy, 'healthy') && hasHistory) flags.push('reported_healthy_but_has_history')

  if (p.weight_kg.measured === 'older' || p.weight_kg.measured === 'unknown') flags.push('weight_stale')

  if (p.vaccines.status === 'unknown' || p.vaccines.value === 'partial' || p.vaccines.value === 'none') {
    flags.push('vaccines_incomplete_or_unknown')
  }
  return flags
}
