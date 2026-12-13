import { PEDIATRIC_PROTOCOL, JEV_QUESTION_BANK } from "@upa/triage-core";
import type { BenchCase } from "./cases.ts";

/** Hechos del caso -> valor de un slot del protocolo (null = el padre no sabe / no lo midió). */
export function slotValue(c: BenchCase, slot: string): number | boolean | null {
  if (slot === "age_months") return c.age_months;
  if (slot === "temperature_c") return c.facts.temperature_c;
  if (slot === "respiratory_rate") return c.facts.respiratory_rate;
  if (slot === "intercostal_retractions") return c.facts.intercostal_retractions;
  if (slot === "hours_without_urine") return c.facts.hours_without_urine;
  const f = c.facts.flags[slot];
  return f === undefined ? null : f;
}
export function bankValue(c: BenchCase, id: string): "yes" | "no" | "unsure" { return c.bank[id] ?? "unsure"; }

/** Los MISMOS hechos, redactados para el cuidador simulado LLM (harness y LLM directo). */
export function hiddenFacts(c: BenchCase): { knows: string[]; does_not_know: string[] } {
  const knows: string[] = [], dnk: string[] = [];
  const yn = (v: boolean) => (v ? "sí" : "no");
  for (const s of PEDIATRIC_PROTOCOL.slots) {
    if (s.id === "age_months") continue;
    const v = slotValue(c, s.id as string);
    if (v === null) dnk.push('No sabe / no midió: "' + s.question + '"');
    else if (typeof v === "boolean") knows.push('Si le preguntan "' + s.question + '" responde: ' + yn(v) + ".");
    else knows.push('Si le preguntan "' + s.question + '" responde: ' + v + (s.unit ? " " + s.unit : "") + ".");
  }
  for (const q of JEV_QUESTION_BANK) {
    if (q.coreSlot) continue;
    const v = bankValue(c, q.id);
    if (v === "unsure") dnk.push('No sabe: "' + q.text + '"');
    else knows.push('Si le preguntan "' + q.text + '" responde: ' + (v === "yes" ? "sí" : "no") + ".");
  }
  knows.push("Lo que contó en su relato inicial.");
  return { knows, does_not_know: dnk };
}
export function harnessScenario(c: BenchCase) {
  const hf = hiddenFacts(c);
  const f = c.facts.flags;
  const red: Record<string, string> = {};
  if (c.set === "b") {
    red.rf_aspecto = f.feeding_refusal_or_lethargy || f.appearance_abnormal ? "ojos_cerrados" : "normal";
    red.rf_respiracion = c.facts.intercostal_retractions ? "tiraje" : "normal";
    red.rf_color = f.cyanosis ? "azulado" : f.circulation_abnormal ? "palido" : "normal";
  }
  return {
    id: "custom", title: c.id,
    profile: { age_months: c.age_months, weight_kg: c.weight_kg, vaccines: "unknown" as const, chronic_meds: "unknown", hospitalizations: "unknown", self_reported_healthy: "unknown" as const },
    narrative: c.story,
    hidden_facts: { knows: hf.knows, does_not_know: hf.does_not_know, red_flags: red, mock_answers: {} },
    reference_disposition: "PLACEHOLDER requiere revisión pediátrica" as const,
  };
}
const MAP: [RegExp, string][] = [
  [/bronquiolitis/i, "dx-bronquiolitis-leve"], [/neumon/i, "dx-neumonia"], [/urinari|\bitu\b|pielonef|cistitis/i, "dx-itu"], [/otitis/i, "dx-otitis-media"],
  [/sin foco|fiebre sin|febril sin|foco no/i, "dx-sindrome-febril-sin-foco"],
  [/v[ií]as a[eé]reas superiores|\bivas\b|resfr|catarro|infecci[oó]n respiratoria alta|respiratoria viral|virus|viral|rinofaring|cuadro viral/i, "dx-ivas"],
];
/** Mapeo de etiquetas libres de un LLM al catálogo de 6 diagnósticos (heurístico, por palabras clave). */
export function labelToCatalog(label: string): string | null { for (const [re, id] of MAP) if (re.test(label)) return id; return null; }
