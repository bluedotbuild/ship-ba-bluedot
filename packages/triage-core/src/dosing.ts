/**
 * Dosis pediátrica determinística por peso (mg/kg). Pura e isomórfica, sin LLM y sin punto flotante en el cálculo:
 * todo se hace en enteros (gramos de peso × mg/kg = microgramos exactos).
 *
 * BORRADOR pendiente de aprobación clínica del Dr. Pablo Alfaro. En la demo se muestra solo como ejemplo sintético.
 * Referencia de principios: NSW CEC — Weight-based medicine dosing.
 */

export const DOSING_CATALOG_VERSION = "dosing-catalog@2026-12-13.draft";

export type DrugId = "paracetamol" | "ibuprofen";

export interface DrugDosingRule {
  readonly id: DrugId;
  readonly name: string;
  /** Palabras que, si aparecen en las alergias del perfil, bloquean la propuesta. */
  readonly allergyKeywords: readonly string[];
  /** Enteros (mg). */
  readonly mgPerKgPerDose: number;
  readonly maxMgPerDose: number;
  readonly mgPerKgPerDayMax: number;
  readonly maxMgPerDay: number;
  readonly everyHours: number;
  readonly maxDosesPerDay: number;
  /** Edad mínima permitida (meses, inclusiva). */
  readonly minAgeMonths: number;
  readonly minWeightKg: number;
  /** Paso de redondeo en mg (entero). Siempre HACIA ABAJO: el redondeo nunca sube la dosis por encima de mg/kg. */
  readonly roundingStepMg: number;
}

export const DOSING_CATALOG: Readonly<Record<DrugId, DrugDosingRule>> = Object.freeze({
  paracetamol: Object.freeze({
    id: "paracetamol",
    name: "Paracetamol",
    allergyKeywords: Object.freeze(["paracetamol", "acetaminofen", "acetaminophen", "tylenol"]),
    mgPerKgPerDose: 15,
    maxMgPerDose: 1000,
    mgPerKgPerDayMax: 60,
    maxMgPerDay: 4000,
    everyHours: 6,
    maxDosesPerDay: 4,
    minAgeMonths: 1,
    minWeightKg: 2.5,
    roundingStepMg: 1,
  }),
  ibuprofen: Object.freeze({
    id: "ibuprofen",
    name: "Ibuprofeno",
    allergyKeywords: Object.freeze(["ibuprofeno", "ibuprofen", "aine", "nsaid", "antiinflamatorio"]),
    mgPerKgPerDose: 10,
    maxMgPerDose: 400,
    mgPerKgPerDayMax: 40,
    maxMgPerDay: 1200,
    everyHours: 8,
    maxDosesPerDay: 3,
    minAgeMonths: 6,
    minWeightKg: 5,
    roundingStepMg: 1,
  }),
});

export interface DoseRequest {
  readonly drug: DrugId;
  readonly weightKg: number;
  readonly ageMonths: number;
  /** Obligatorio: [] = sin alergias confirmadas; "unknown" bloquea la propuesta. */
  readonly allergies: readonly string[] | "unknown";
  /** mg de este fármaco ya administrados en las últimas 24 h (0 si ninguno). Obligatorio. */
  readonly mgGivenLast24h: number;
  /** Tomas de este fármaco ya administradas en las últimas 24 h (0 si ninguna). Obligatorio. */
  readonly dosesGivenLast24h: number;
}

export type DoseBlockReason =
  | "unknown_drug"
  | "invalid_weight"
  | "invalid_age"
  | "below_min_age"
  | "below_min_weight"
  | "allergy"
  | "allergies_unknown"
  | "invalid_prior_dose"
  | "daily_max_reached";

export type DoseResult =
  | {
      readonly ok: true;
      readonly drug: DrugId;
      readonly name: string;
      readonly catalogVersion: string;
      /** Peso usado, redondeado a gramos enteros. */
      readonly weightGrams: number;
      readonly mgPerKgPerDose: number;
      /** Dosis exacta por peso, antes de redondear y de topes (mg). */
      readonly exactMg: number;
      /** Dosis por toma final (mg, múltiplo de roundingStepMg, nunca mayor a exactMg ni a maxMgPerDose). */
      readonly doseMg: number;
      readonly cappedByMaxPerDose: boolean;
      readonly everyHours: number;
      /** Tomas permitidas por día después de aplicar el tope diario. */
      readonly dosesPerDay: number;
      readonly maxDailyMg: number;
      readonly dailyTotalMg: number;
      readonly cappedByDailyMax: boolean;
      readonly rounding: "down";
      readonly explanation: string;
    }
  | { readonly ok: false; readonly drug: string; readonly reason: DoseBlockReason; readonly explanation: string };

const MICRO = 1000; // 1 mg = 1000 µg

/** mg (entero o µg exacto) a número de mg sin ruido de punto flotante. */
const toMg = (micro: number) => micro / MICRO;

function normalize(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Calcula la dosis por toma y el máximo diario.
 * exact(µg) = gramos × mg/kg; dosis = floor(exact / paso) × paso; luego min(dosis, maxMgPerDose).
 * Tope diario = min(mg/kg/día × peso, maxMgPerDay); si dosis × tomas lo supera, se reducen las tomas.
 */
export function calculatePediatricDose(req: DoseRequest): DoseResult {
  const rule = (DOSING_CATALOG as Record<string, DrugDosingRule | undefined>)[req.drug];
  const block = (reason: DoseBlockReason, explanation: string): DoseResult => ({ ok: false, drug: String(req.drug), reason, explanation });
  if (!rule) return block("unknown_drug", "Fármaco fuera del catálogo aprobado: " + String(req.drug) + ".");
  if (typeof req.weightKg !== "number" || !Number.isFinite(req.weightKg) || req.weightKg < 0.5 || req.weightKg > 150) {
    return block("invalid_weight", "Peso inválido o dudoso (" + String(req.weightKg) + " kg): se bloquea la propuesta farmacológica.");
  }
  if (typeof req.ageMonths !== "number" || !Number.isFinite(req.ageMonths) || req.ageMonths < 0 || req.ageMonths > 216) {
    return block("invalid_age", "Edad inválida (" + String(req.ageMonths) + " meses).");
  }
  if (req.ageMonths < rule.minAgeMonths) {
    return block("below_min_age", rule.name + " no está aprobado en menores de " + rule.minAgeMonths + " meses (edad: " + req.ageMonths + ").");
  }
  if (req.weightKg < rule.minWeightKg) {
    return block("below_min_weight", rule.name + " requiere al menos " + rule.minWeightKg + " kg.");
  }
  if (req.allergies === "unknown" || !Array.isArray(req.allergies)) {
    return block("allergies_unknown", "Alergias desconocidas: hay que confirmarlas antes de proponer " + rule.name + ".");
  }
  if (!Number.isInteger(req.dosesGivenLast24h) || req.dosesGivenLast24h < 0) {
    return block("invalid_prior_dose", "Cantidad de tomas previas en 24 h inválida: " + String(req.dosesGivenLast24h) + ".");
  }
  if (typeof req.mgGivenLast24h !== "number" || !Number.isFinite(req.mgGivenLast24h) || req.mgGivenLast24h < 0) {
    return block("invalid_prior_dose", "Dato de dosis previas en 24 h inválido: " + String(req.mgGivenLast24h) + ".");
  }
  const allergy = req.allergies.find((a) => rule.allergyKeywords.some((k) => normalize(a).includes(normalize(k))));
  if (allergy) return block("allergy", "Alergia registrada («" + allergy + "»): se bloquea " + rule.name + ".");

  // Gramos enteros redondeando HACIA ABAJO (vía miligramos para no arrastrar ruido de punto flotante): nunca sube la dosis.
  const weightGrams = Math.floor(Math.round(req.weightKg * 1_000_000) / 1000);
  const exactMicro = weightGrams * rule.mgPerKgPerDose; // g × mg/kg = µg exactos (enteros)
  const step = rule.roundingStepMg * MICRO;
  const roundedMicro = Math.floor(exactMicro / step) * step;
  const maxDoseMicro = rule.maxMgPerDose * MICRO;
  const doseMicro = Math.min(roundedMicro, maxDoseMicro);
  const cappedByMaxPerDose = roundedMicro > maxDoseMicro;

  const maxDailyMicro = Math.min(Math.floor((weightGrams * rule.mgPerKgPerDayMax) / step) * step, rule.maxMgPerDay * MICRO);
  const naturalDoses = Math.min(Math.floor(24 / rule.everyHours), rule.maxDosesPerDay);
  const dosesPerDay = doseMicro > 0 ? Math.min(naturalDoses, Math.floor(maxDailyMicro / doseMicro)) : 0;
  const cappedByDailyMax = dosesPerDay < naturalDoses;
  const givenMicro = Math.ceil(req.mgGivenLast24h * MICRO);
  if (req.dosesGivenLast24h >= dosesPerDay) {
    return block("daily_max_reached", "Ya recibió " + req.dosesGivenLast24h + " tomas en 24 h: el máximo es " + dosesPerDay + " tomas/día de " + rule.name + ".");
  }
  if (doseMicro <= 0 || givenMicro + doseMicro > maxDailyMicro) {
    return block("daily_max_reached", "Con " + req.mgGivenLast24h + " mg en las últimas 24 h, otra toma de " + toMg(doseMicro) + " mg supera el máximo diario de " + toMg(maxDailyMicro) + " mg.");
  }

  const doseMg = toMg(doseMicro);
  const exactMg = toMg(exactMicro);
  return {
    ok: true,
    drug: rule.id,
    name: rule.name,
    catalogVersion: DOSING_CATALOG_VERSION,
    weightGrams,
    mgPerKgPerDose: rule.mgPerKgPerDose,
    exactMg,
    doseMg,
    cappedByMaxPerDose,
    everyHours: rule.everyHours,
    dosesPerDay,
    maxDailyMg: toMg(maxDailyMicro),
    dailyTotalMg: toMg(doseMicro * dosesPerDay),
    cappedByDailyMax,
    rounding: "down",
    explanation:
      rule.name + ": " + rule.mgPerKgPerDose + " mg/kg × " + toMg(weightGrams) + " kg = " + exactMg + " mg → " + doseMg +
      " mg por toma (redondeo hacia abajo a " + rule.roundingStepMg + " mg" + (cappedByMaxPerDose ? ", tope " + rule.maxMgPerDose + " mg/toma" : "") +
      ") cada " + rule.everyHours + " h, máx. " + dosesPerDay + " tomas/día (" + toMg(doseMicro * dosesPerDay) + " mg ≤ " + toMg(maxDailyMicro) + " mg/día).",
  };
}
