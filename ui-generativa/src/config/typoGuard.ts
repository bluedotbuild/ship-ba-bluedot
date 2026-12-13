/**
 * TYPO GUARD: el único lugar con rangos numéricos del wizard.
 *
 * NO son umbrales clínicos: solo atrapan errores de tipeo groseros ("350" en vez de "35").
 * Si el valor cae afuera, se muestra "Escribiste X. ¿Es correcto?" y la persona confirma o
 * corrige. El valor nunca se rechaza ni se interpreta.
 */
export const TYPO_GUARD = {
  weight_kg: { min: 0.5, max: 150 },
  height_cm: { min: 25, max: 220 },
  age_months: { max: 216 },
} as const

export const isWeightSuspicious = (kg: number) => kg < TYPO_GUARD.weight_kg.min || kg > TYPO_GUARD.weight_kg.max
export const isHeightSuspicious = (cm: number) => cm < TYPO_GUARD.height_cm.min || cm > TYPO_GUARD.height_cm.max
export const isAgeSuspicious = (months: number) => months > TYPO_GUARD.age_months.max
