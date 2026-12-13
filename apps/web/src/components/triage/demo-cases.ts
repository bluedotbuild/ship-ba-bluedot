import type { PatientBase } from "@upa/contracts";
import { LUCAS_CONSULT_TEXT } from "@upa/contracts/fixtures";
import { ageInMonthsAt } from "@upa/triage-core";

export type DemoCaseId = "tos2a" | "lucas" | "neonatal" | "sofi" | "clean";

/** Casos SINTÉTICOS para la demo de Ship BA (no son pacientes reales). */
export interface DemoCase {
  readonly id: DemoCaseId;
  readonly title: string;
  readonly childName: string;
  readonly ageMonths: number;
  readonly weightKg: number;
  readonly conditions: readonly string[];
  readonly allergies: readonly string[];
  /** Relato precargado en el input (un click para la demo). */
  readonly consultText: string;
  /** Qué debería pasar, para el guion de 90 segundos. */
  readonly script: string;
}

export const DEMO_CASES: readonly DemoCase[] = [
  {
    // Mismo caso que la viñeta «tos_respiracion_2a» de /harness (edad, peso y relato idénticos), para comparar las 3 variantes.
    id: "tos2a",
    title: "Tos con respiración rápida, 2 años (mismo caso que Harness)",
    childName: "Nene de 2 años",
    ageMonths: 26,
    weightKg: 12,
    conditions: [],
    allergies: [],
    consultText: "Hace tres días que tose, sobre todo de noche. Hoy me parece que respira más rápido que lo normal. Lo cuida la abuela durante el día.",
    script: "Mismo relato que en Harness: el protocolo pide frecuencia respiratoria, tiraje y temperatura antes de seguir.",
  },
  {
    id: "lucas",
    title: "Lucas · 8m fiebre y tos",
    childName: "Lucas",
    ageMonths: 8,
    weightKg: 8.5,
    conditions: [],
    allergies: [],
    consultText: LUCAS_CONSULT_TEXT,
    script: "Relato → queda 1 pregunta decisiva (tiraje) → «Sin tiraje» → listo para diagnóstico y firma.",
  },
  {
    id: "neonatal",
    title: "Bebé 2m fiebre neonatal",
    childName: "Bebé Martina",
    ageMonths: 2,
    weightKg: 5.1,
    conditions: ["Nacida a término"],
    allergies: [],
    consultText: "Tiene 38,4 de fiebre desde la tarde y está molesta",
    script: "Fiebre ≥ 38 °C en < 3 meses → el circuit breaker corta en el primer turno (FEVER_NEONATAL).",
  },
  {
    id: "sofi",
    title: "Sofi · 14m dificultad respiratoria",
    childName: "Sofi",
    ageMonths: 14,
    weightKg: 10.2,
    conditions: ["Broncoespasmo a repetición"],
    allergies: ["Ibuprofeno"],
    consultText: "Desde anoche tiene 38,5 y la veo respirar muy rápido, con mucha tos",
    script: "Pide medir la frecuencia respiratoria con el Tap-Timer: ≥ 40 rpm dispara urgencia; si no, sigue con tiraje.",
  },
  {
    id: "clean",
    title: "Caso limpio desde cero",
    childName: "Paciente demo",
    ageMonths: 30,
    weightKg: 13.5,
    conditions: [],
    allergies: [],
    consultText: "",
    script: "Sin relato: el motor arranca con todos los obligatorios pendientes y poda a medida que respondés.",
  },
];

export function demoCase(id: DemoCaseId): DemoCase {
  return DEMO_CASES.find((c) => c.id === id) ?? DEMO_CASES[0]!;
}

/**
 * Fecha de nacimiento sintética coherente con la edad en meses al instante `nowMs`
 * (el reducer exige que ageMonths coincida con birthDate en cada turno).
 */
export function birthDateFor(ageMonths: number, nowMs: number): string {
  const now = new Date(nowMs);
  const nowIso = now.toISOString();
  for (let back = 5; back < 40; back++) {
    const iso = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - ageMonths, now.getUTCDate() - back, 12)).toISOString();
    if (ageInMonthsAt(iso, nowIso) === ageMonths) return iso;
  }
  throw new Error("No se pudo derivar una fecha de nacimiento para " + ageMonths + " meses");
}

export function patientBaseFor(c: DemoCase, nowMs: number): PatientBase {
  return {
    childName: c.childName,
    birthDate: birthDateFor(c.ageMonths, nowMs),
    ageMonths: c.ageMonths,
    weightKg: c.weightKg,
    conditions: [...c.conditions],
    allergies: [...c.allergies],
  };
}
