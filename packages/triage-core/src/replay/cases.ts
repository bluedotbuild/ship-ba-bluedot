import type { Branch, FactSlotId, PatientBase, SlotObservation } from "@upa/contracts";
import type { TriageStatus } from "../types";

/**
 * Set de replay: 200 consultas pediátricas SINTÉTICAS y anonimizadas (no son pacientes reales).
 * Generador determinístico (semilla fija, PRNG mulberry32): mismo set en server y browser, siempre.
 * Cada caso trae el resultado esperado por construcción clínica, así el replay es también un eval.
 */
export type ReplayCategory =
  | "fever_neonatal_urgent"
  | "fever_neonatal_borderline"
  | "bronchiolitis_retractions"
  | "tachypnea_under_12m_urgent"
  | "tachypnea_under_12m_borderline"
  | "tachypnea_12_to_60m"
  | "tachypnea_from_60m"
  | "seizure"
  | "dehydration_severe"
  | "dehydration_mild"
  | "mild"
  | "lethargy_or_cyanosis"
  | "followup_worsened"
  | "followup_improved"
  | "low_confidence_red_flag"
  | "incomplete";

export interface ReplayCase {
  readonly id: string;
  readonly label: string;
  readonly category: ReplayCategory;
  readonly base: PatientBase;
  readonly facts: readonly SlotObservation[];
  readonly screenSlots: readonly FactSlotId[];
  readonly expected: { readonly status: TriageStatus; readonly branch: Branch | null; readonly ruleId: string | null };
}

const PLAN: readonly [ReplayCategory, number][] = [
  ["fever_neonatal_urgent", 18],
  ["fever_neonatal_borderline", 8],
  ["bronchiolitis_retractions", 26],
  ["tachypnea_under_12m_urgent", 18],
  ["tachypnea_under_12m_borderline", 12],
  ["tachypnea_12_to_60m", 10],
  ["tachypnea_from_60m", 6],
  ["seizure", 14],
  ["dehydration_severe", 16],
  ["dehydration_mild", 10],
  ["mild", 30],
  ["lethargy_or_cyanosis", 8],
  ["followup_worsened", 12],
  ["followup_improved", 6],
  ["low_confidence_red_flag", 4],
  ["incomplete", 2],
];

const NAMES = ["Lucas", "Emma", "Mateo", "Olivia", "Benjamín", "Martina", "Thiago", "Sofía", "Bautista", "Isabella", "Felipe", "Catalina", "Joaquín", "Mía", "Santino", "Delfina", "Lorenzo", "Alma", "Valentino", "Renata"];

const DEHYDRATION_SLOTS: readonly FactSlotId[] = ["hours_without_urine", "dry_mouth", "no_tears", "persistent_vomiting", "fluid_refusal"];

type Rand = () => number;

function mulberry32(seed: number): Rand {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function int(rand: Rand, min: number, max: number): number {
  return min + Math.floor(rand() * (max - min + 1));
}

function tenth(rand: Rand, min: number, max: number): number {
  return int(rand, Math.round(min * 10), Math.round(max * 10)) / 10;
}

function pick<T>(rand: Rand, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)]!;
}

/** Base del replay: domingo 13/12/2026 03:00 (-03:00). */
function isoAt(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return "2026-12-13T" + String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + ":00-03:00";
}

function birthDate(ageMonths: number): string {
  let y = 2026;
  let mo = 12 - ageMonths;
  while (mo <= 0) {
    mo += 12;
    y -= 1;
  }
  return y + "-" + String(mo).padStart(2, "0") + "-13T00:00:00-03:00";
}

function normalRr(rand: Rand, age: number): number {
  if (age < 12) return int(rand, 28, 48);
  if (age < 60) return int(rand, 22, 36);
  return int(rand, 16, 26);
}

class CaseBuilder {
  readonly facts: SlotObservation[] = [];
  private n = 0;
  constructor(private readonly caseId: string) {}

  add(slot: FactSlotId, value: number | boolean, opts: { confidence?: number; quote?: string; minutes?: number; source?: SlotObservation["source"]; extractedBy?: SlotObservation["extractedBy"]; turnId?: string } = {}): this {
    const minutes = opts.minutes ?? 180;
    this.n++;
    this.facts.push({
      id: this.caseId + "-f" + this.n,
      slot,
      value,
      confidence: opts.confidence ?? 0.95,
      quote: opts.quote ?? null,
      source: opts.source ?? "parent_text",
      extractedBy: opts.extractedBy ?? "frontier",
      observedAt: isoAt(minutes),
      turnId: opts.turnId ?? (minutes >= 540 ? "t-fu1" : "t-consult"),
      accepted: false,
    });
    return this;
  }
}

/** Genera el set (default: 200 casos con semilla 20261213). */
export function generatePediatricReplayCases(seed = 20261213): ReplayCase[] {
  const rand = mulberry32(seed);
  const cases: ReplayCase[] = [];
  let n = 0;
  for (const [category, count] of PLAN) {
    for (let k = 0; k < count; k++) {
      n++;
      const id = "replay-" + String(n).padStart(3, "0");
      const name = NAMES[(n - 1) % NAMES.length]!;
      cases.push(makeCase(rand, id, name, category));
    }
  }
  return cases;
}

function makeCase(rand: Rand, id: string, name: string, category: ReplayCategory): ReplayCase {
  const b = new CaseBuilder(id);
  let age = 8;
  let screenSlots: FactSlotId[] = [];
  let expected: ReplayCase["expected"] = { status: "ready", branch: "C_READY_FOR_DX", ruleId: null };
  const urgent = (ruleId: string): ReplayCase["expected"] => ({ status: "tripped", branch: "B_URGENT", ruleId });
  let label = "";

  const vitals = (temp: number, rr: number, retractions: boolean) => {
    b.add("temperature_c", temp, { quote: "tiene " + String(temp).replace(".", ",") });
    b.add("respiratory_rate", rr, { quote: "le conté " + rr + " respiraciones por minuto" });
    b.add("intercostal_retractions", retractions, { source: "measured_widget", extractedBy: "deterministic", quote: retractions ? "medido: «Con tiraje»" : "medido: «Sin tiraje»", minutes: 181, turnId: "t-measure-0" });
  };

  switch (category) {
    case "fever_neonatal_urgent": {
      age = int(rand, 0, 2);
      const temp = tenth(rand, 38.0, 39.6);
      vitals(temp, int(rand, 32, 48), false);
      expected = urgent("FEVER_NEONATAL");
      label = "Fiebre " + temp + " °C en lactante de " + age + " meses";
      break;
    }
    case "fever_neonatal_borderline": {
      age = int(rand, 0, 2);
      const temp = tenth(rand, 37.5, 37.9);
      vitals(temp, int(rand, 32, 48), false);
      label = "Febrícula " + temp + " °C en lactante de " + age + " meses";
      break;
    }
    case "bronchiolitis_retractions": {
      age = int(rand, 3, 23);
      vitals(tenth(rand, 37.0, 38.9), int(rand, 28, 38), true);
      expected = urgent("RESP_RETRACTIONS");
      label = "Bronquiolitis con tiraje, " + age + " meses";
      break;
    }
    case "tachypnea_under_12m_urgent": {
      age = int(rand, 3, 11);
      const rr = int(rand, 60, 72);
      vitals(tenth(rand, 37.0, 38.9), rr, false);
      expected = urgent("RESP_TACHYPNEA_UNDER_12M");
      label = "Taquipnea " + rr + " rpm, " + age + " meses";
      break;
    }
    case "tachypnea_under_12m_borderline": {
      age = int(rand, 3, 11);
      const rr = int(rand, 50, 59);
      vitals(tenth(rand, 37.0, 38.9), rr, false);
      label = "FR " + rr + " rpm (bajo el corte de 60), " + age + " meses";
      break;
    }
    case "tachypnea_12_to_60m": {
      age = int(rand, 12, 59);
      const rr = int(rand, 40, 55);
      vitals(tenth(rand, 37.0, 39.2), rr, false);
      expected = urgent("RESP_TACHYPNEA_12_TO_60M");
      label = "Taquipnea " + rr + " rpm, " + age + " meses";
      break;
    }
    case "tachypnea_from_60m": {
      age = int(rand, 60, 144);
      const rr = int(rand, 30, 40);
      vitals(tenth(rand, 37.0, 39.2), rr, false);
      expected = urgent("RESP_TACHYPNEA_FROM_60M");
      label = "Taquipnea " + rr + " rpm, " + age + " meses";
      break;
    }
    case "seizure": {
      age = int(rand, 6, 59);
      vitals(tenth(rand, 38.5, 40.0), normalRr(rand, age), false);
      b.add("seizure", true, { confidence: 0.93, quote: pick(rand, ["se puso rígido y se le fueron los ojos para arriba", "se sacudió entero un minuto y no respondía", "tuvo una convulsión con la fiebre hace media hora"]) });
      expected = urgent("SEIZURE_ACTIVE_OR_RECENT");
      label = "Convulsión febril, " + age + " meses";
      break;
    }
    case "dehydration_severe": {
      age = int(rand, 6, 71);
      vitals(tenth(rand, 37.0, 38.5), normalRr(rand, age), false);
      const variant = int(rand, 0, 2);
      const hours = variant === 0 ? int(rand, 8, 14) : int(rand, 2, 5);
      b.add("hours_without_urine", hours, { quote: "hace " + hours + " horas que no hace pis" });
      b.add("dry_mouth", variant === 1);
      b.add("no_tears", variant === 1);
      b.add("persistent_vomiting", variant === 2);
      b.add("fluid_refusal", variant === 2);
      screenSlots = [...DEHYDRATION_SLOTS];
      expected = urgent("DEHYDRATION_SEVERE");
      label = "Deshidratación severa (" + ["anuria " + hours + " h", "boca seca sin lágrimas", "vómitos + rechazo de líquidos"][variant] + "), " + age + " meses";
      break;
    }
    case "dehydration_mild": {
      age = int(rand, 6, 71);
      vitals(tenth(rand, 36.8, 38.2), normalRr(rand, age), false);
      const hours = int(rand, 4, 7);
      b.add("hours_without_urine", hours, { quote: "hace " + hours + " horas que no hace pis" });
      b.add("dry_mouth", true);
      b.add("no_tears", false);
      b.add("persistent_vomiting", false);
      b.add("fluid_refusal", false);
      screenSlots = [...DEHYDRATION_SLOTS];
      label = "Gastroenteritis leve, " + hours + " h sin orinar, " + age + " meses";
      break;
    }
    case "mild": {
      age = int(rand, 3, 120);
      vitals(tenth(rand, 36.6, 38.9), normalRr(rand, age), false);
      if (rand() < 0.5) b.add("feeding_refusal_or_lethargy", false, { quote: "come bien" });
      if (rand() < 0.3) b.add("appearance_abnormal", false, { quote: "está jugando y se ríe" });
      label = "Cuadro leve (catarro / fiebre sin signos de alarma), " + age + " meses";
      break;
    }
    case "lethargy_or_cyanosis": {
      age = int(rand, 1, 36);
      vitals(tenth(rand, 37.0, 37.9), normalRr(rand, age), false);
      const cyan = rand() < 0.5;
      b.add(cyan ? "cyanosis" : "feeding_refusal_or_lethargy", true, { quote: cyan ? "se le pusieron los labios azules" : "no quiere tomar nada y está planchado" });
      expected = urgent(cyan ? "RESP_CYANOSIS" : "NEURO_LETHARGY_OR_FEEDING_REFUSAL");
      label = (cyan ? "Cianosis" : "Letargia / rechazo del alimento") + ", " + age + " meses";
      break;
    }
    case "followup_worsened": {
      age = int(rand, 3, 23);
      b.add("temperature_c", tenth(rand, 37.5, 38.8));
      b.add("respiratory_rate", int(rand, 28, 38));
      b.add("intercostal_retractions", false, { confidence: 0.99, source: "measured_widget", extractedBy: "deterministic", minutes: 181, turnId: "t-measure-0", quote: "medido: «Sin tiraje»" });
      b.add("intercostal_retractions", true, { confidence: 0.9, source: "followup", extractedBy: "deterministic", minutes: 540, turnId: "t-fu1-0", quote: "+6 h, medido: «Con tiraje»" });
      expected = urgent("RESP_RETRACTIONS");
      label = "Seguimiento +6 h: aparece tiraje, " + age + " meses";
      break;
    }
    case "followup_improved": {
      age = int(rand, 3, 11);
      b.add("temperature_c", tenth(rand, 37.5, 38.8));
      b.add("respiratory_rate", int(rand, 60, 66), { confidence: 0.9, quote: "contó muchas respiraciones" });
      b.add("intercostal_retractions", false, { source: "measured_widget", extractedBy: "deterministic", minutes: 181, turnId: "t-measure-0" });
      const rr = int(rand, 40, 48);
      b.add("respiratory_rate", rr, { confidence: 0.95, source: "followup", extractedBy: "deterministic", minutes: 540, turnId: "t-fu1-0", quote: "+6 h, tap-counter: " + rr + " rpm" });
      label = "Seguimiento +6 h: baja la FR a " + rr + " rpm, " + age + " meses";
      break;
    }
    case "low_confidence_red_flag": {
      age = int(rand, 3, 36);
      vitals(tenth(rand, 37.0, 38.5), normalRr(rand, age), false);
      b.add("cyanosis", true, { confidence: 0.55, quote: "no sé si está medio violeta o es la luz" });
      expected = { status: "confirming", branch: null, ruleId: null };
      label = "Posible cianosis con confianza baja, " + age + " meses";
      break;
    }
    case "incomplete": {
      age = int(rand, 3, 11);
      b.add("temperature_c", tenth(rand, 37.5, 38.8));
      b.add("respiratory_rate", normalRr(rand, age));
      expected = { status: "collecting", branch: null, ruleId: null };
      label = "Falta medir tiraje, " + age + " meses";
      break;
    }
  }

  const base: PatientBase = {
    childName: name,
    birthDate: birthDate(age),
    ageMonths: age,
    weightKg: Math.round((3.5 + age * 0.25) * 10) / 10,
    conditions: [],
    allergies: [],
  };
  return { id, label, category, base, facts: b.facts, screenSlots, expected };
}

/** Los 200 casos del replay (congelados). */
export const PEDIATRIC_REPLAY_CASES: readonly ReplayCase[] = Object.freeze(generatePediatricReplayCases());
