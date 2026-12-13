/**
 * Jev · política de decisión por turno (fase 2 «INFO_GAIN» real).
 *
 * En cada turno decide UNA de tres acciones:
 *   - "urgent": el motor (@upa/triage-core) disparó una regla roja. Nada la anula ni la baja.
 *   - "ask":    la próxima pregunta. Si queda un dato de seguridad (decisivo, en conflicto o por confirmar) o un
 *               obligatorio del protocolo, se pregunta eso SÍ O SÍ («pregunta de seguridad obligatoria»). Si no,
 *               la pregunta del banco con mayor ganancia de información esperada (bits) sobre los diagnósticos.
 *   - "stop":   dejar de preguntar y pasar todo al LLM. Prohibido mientras quede algo de seguridad u obligatorio.
 *
 * 100 % puro y determinístico (mismo input → mismo output → mismo jevHash en el browser y en el server).
 * No toca el decisionHash del motor: es una capa aparte, auditada con su propio hash.
 *
 * TABLA DE VEROSIMILITUD Y PRIORS: BORRADOR GENERADO, PENDIENTE DE VALIDACIÓN CLÍNICA DE PABLO.
 */
import type { FactSlotId } from "@upa/contracts";
import { canonicalJson } from "./canonical";
import { sha256Hex } from "./sha256";

export const JEV_POLICY_VERSION = "jev-policy-v1" as const;
export const JEV_IG_STOP_BITS = 0.1;
export const JEV_TOP_STOP_PROBABILITY = 0.85;
export const JEV_MAX_BANK_QUESTIONS = 8;
/** Debajo de esto una pregunta ya no separa los diagnósticos vivos (✂). */
export const JEV_QUESTION_PRUNE_BITS = 0.02;
/** Debajo de esto un diagnóstico queda «descartado» por el cálculo (los «no hay que perderlo» siguen a descartar). */
export const JEV_DX_PRUNE_PROBABILITY = 0.05;

export const JEV_DIAGNOSES = [
  { id: "dx-ivas", label: "Infección respiratoria alta viral", short: "IVAS" },
  { id: "dx-bronquiolitis-leve", label: "Bronquiolitis leve", short: "Bronquiolitis" },
  { id: "dx-otitis-media", label: "Otitis media aguda", short: "Otitis" },
  { id: "dx-neumonia", label: "Neumonía", short: "Neumonía" },
  { id: "dx-itu", label: "Infección urinaria", short: "Infección urinaria" },
  { id: "dx-sindrome-febril-sin-foco", label: "Síndrome febril sin foco", short: "Fiebre sin foco" },
] as const;
export type JevDiagnosisId = (typeof JEV_DIAGNOSES)[number]["id"];
const DX_IDS: readonly JevDiagnosisId[] = JEV_DIAGNOSES.map((d) => d.id);

type Row = Readonly<Record<JevDiagnosisId, number>>;
const row = (ivas: number, bronq: number, otitis: number, neum: number, itu: number, sfsf: number): Row => ({
  "dx-ivas": ivas, "dx-bronquiolitis-leve": bronq, "dx-otitis-media": otitis, "dx-neumonia": neum, "dx-itu": itu, "dx-sindrome-febril-sin-foco": sfsf,
});

export type AgeBand = "under3m" | "3to24m" | "over24m";
export function ageBand(ageMonths: number): AgeBand {
  return ageMonths < 3 ? "under3m" : ageMonths < 24 ? "3to24m" : "over24m";
}

/** Priors por banda de edad (borrador). Bronquiolitis casi no existe después de los 2 años. */
export const JEV_PRIORS: Readonly<Record<AgeBand, Row>> = {
  under3m: row(0.3, 0.3, 0.05, 0.08, 0.15, 0.12),
  "3to24m": row(0.35, 0.22, 0.18, 0.07, 0.08, 0.1),
  over24m: row(0.5, 0.02, 0.22, 0.1, 0.06, 0.1),
};

export type JevAnswer = "yes" | "no" | "unsure";

export interface BankQuestion {
  readonly id: string;
  readonly text: string;
  readonly short: string;
  readonly help: string;
  /** P(respuesta = sí | diagnóstico). */
  readonly pYes: Row;
  /** Si sale de un dato del protocolo (se responde con su widget, no con chips). */
  readonly coreSlot?: FactSlotId;
}

/** Banco de preguntas diagnósticas (borrador pendiente de validación clínica de Pablo). */
export const JEV_QUESTION_BANK: readonly BankQuestion[] = [
  { id: "q-fiebre", short: "Fiebre ≥ 38 °C", text: "¿Cuánto marcó el termómetro?", help: "La fiebre separa los cuadros virales leves de los que necesitan buscar un foco.", pYes: row(0.6, 0.5, 0.7, 0.9, 0.95, 0.99), coreSlot: "temperature_c" },
  { id: "q-oido", short: "Dolor o tironeo de oreja", text: "¿Se toca o se tironea la oreja, o llora como si le doliera el oído?", help: "En los chicos chiquitos el dolor de oído se ve como tironeo de la oreja o llanto al acostarlo.", pYes: row(0.1, 0.1, 0.8, 0.08, 0.05, 0.05) },
  { id: "q-silbido", short: "Silbido en el pecho", text: "¿Le escuchás un silbido en el pecho cuando respira?", help: "Es un ruido agudo, como un silbido, sobre todo al largar el aire.", pYes: row(0.08, 0.8, 0.1, 0.35, 0.02, 0.02) },
  { id: "q-mocos", short: "Mocos o nariz tapada", text: "¿Tiene mocos o la nariz tapada?", help: "Mocos claros o espesos, o ruido de nariz tapada al tomar la teta o la mamadera.", pYes: row(0.92, 0.85, 0.75, 0.5, 0.1, 0.08) },
  { id: "q-tos", short: "Tos", text: "¿Tiene tos?", help: "Cualquier tos, seca o con catarro.", pYes: row(0.7, 0.92, 0.45, 0.88, 0.05, 0.05) },
  { id: "q-dias-fiebre", short: "Fiebre hace 3 días o más", text: "¿Hace 3 días o más que tiene fiebre?", help: "Contá desde la primera vez que levantó 38 °C o más.", pYes: row(0.12, 0.2, 0.3, 0.55, 0.5, 0.45) },
  { id: "q-pis", short: "Pis con olor fuerte o dolor al orinar", text: "¿El pis tiene olor muy fuerte, o llora o se queja al hacer pis?", help: "En bebés: olor fuerte en el pañal o llanto cuando moja el pañal.", pYes: row(0.04, 0.04, 0.04, 0.04, 0.6, 0.08) },
  { id: "q-contactos", short: "Contacto con resfriados", text: "¿Alguien en casa o en el jardín está resfriado o con tos?", help: "Hermanos, compañeros del jardín o adultos de la casa.", pYes: row(0.65, 0.65, 0.45, 0.4, 0.12, 0.25) },
  // ── oído ──
  { id: "q-oido-supura", short: "Le sale líquido del oído", text: "¿Le sale líquido o pus del oído?", help: "Una manchita amarilla o húmeda en la almohada o en la oreja.", pYes: row(0.01, 0.01, 0.25, 0.01, 0.01, 0.01) },
  { id: "q-llanto-acostar", short: "Llora más al acostarlo", text: "¿Llora más al acostarlo o se despierta llorando de noche?", help: "El dolor de oído empeora acostado.", pYes: row(0.3, 0.3, 0.7, 0.3, 0.2, 0.2) },
  { id: "q-garganta", short: "Dolor de garganta", text: "¿Le duele la garganta o le cuesta tragar?", help: "En los más chiquitos: rechaza la comida o babea más.", pYes: row(0.4, 0.1, 0.2, 0.15, 0.05, 0.05) },
  { id: "q-ojos", short: "Ojos rojos o con lagañas", text: "¿Tiene los ojos rojos o con lagañas?", help: "Lagañas amarillas o verdes al despertarse.", pYes: row(0.3, 0.15, 0.35, 0.05, 0.03, 0.05) },
  // ── respiratorio ──
  { id: "q-catarro-pecho", short: "Catarro en el pecho", text: "¿Le escuchás ruido de catarro en el pecho, como que «le hierve»?", help: "Un ruido grueso al respirar, distinto del silbido.", pYes: row(0.3, 0.75, 0.3, 0.6, 0.03, 0.03) },
  { id: "q-agitado-comer", short: "Se agita al comer", text: "¿Se cansa o se agita al tomar la teta o la mamadera?", help: "Hace pausas para respirar o no termina la toma.", pYes: row(0.1, 0.55, 0.15, 0.4, 0.1, 0.1) },
  { id: "q-tos-noche", short: "Tose más de noche", text: "¿Tose más de noche o al acostarse?", help: "La tos que lo despierta cuenta.", pYes: row(0.45, 0.6, 0.35, 0.4, 0.03, 0.03) },
  { id: "q-dolor-toser", short: "Dolor de pecho o panza al toser", text: "¿Se queja de dolor en el pecho o en la panza cuando tose?", help: "Se agarra el pecho o llora al toser.", pYes: row(0.05, 0.1, 0.05, 0.45, 0.15, 0.05) },
  // ── fiebre ──
  { id: "q-fiebre-alta", short: "Llegó a 39 °C o más", text: "¿En algún momento llegó a 39 °C o más?", help: "Cualquier medición desde que empezó.", pYes: row(0.3, 0.2, 0.45, 0.6, 0.65, 0.6) },
  { id: "q-escalofrios", short: "Escalofríos", text: "¿Tiene escalofríos o tiembla cuando le sube la fiebre?", help: "Temblores con frío, no convulsiones.", pYes: row(0.2, 0.1, 0.25, 0.45, 0.45, 0.35) },
  { id: "q-come-menos", short: "Come bastante menos", text: "¿Come o toma bastante menos que siempre?", help: "Menos de la mitad de lo habitual.", pYes: row(0.4, 0.6, 0.55, 0.6, 0.5, 0.4) },
  { id: "q-vacunas", short: "Vacunas al día", text: "¿Tiene las vacunas al día?", help: "Según la libreta de vacunación.", pYes: row(0.92, 0.9, 0.9, 0.78, 0.9, 0.85) },
  { id: "q-guarderia", short: "Va al jardín o guardería", text: "¿Va al jardín o a la guardería?", help: "Aunque sea algunas horas por semana.", pYes: row(0.6, 0.6, 0.6, 0.45, 0.4, 0.45) },
  // ── digestivo / urinario ──
  { id: "q-vomitos", short: "Vómitos", text: "¿Vomitó una o más veces?", help: "Vómito, no la bocanada de leche después de comer.", pYes: row(0.15, 0.25, 0.25, 0.25, 0.45, 0.25) },
  { id: "q-diarrea", short: "Diarrea", text: "¿Tiene diarrea?", help: "Más de 3 cacas líquidas en el día.", pYes: row(0.15, 0.1, 0.15, 0.1, 0.25, 0.2) },
  { id: "q-dolor-panza", short: "Dolor de panza", text: "¿Le duele la panza o llora cuando se la tocás?", help: "Se encoge o llora al cambiarle el pañal.", pYes: row(0.08, 0.05, 0.08, 0.2, 0.45, 0.15) },
  { id: "q-pis-seguido", short: "Hace pis más seguido", text: "¿Hace pis más seguido o en poquita cantidad?", help: "En bebés: muchos pañales con poquito pis.", pYes: row(0.05, 0.05, 0.05, 0.05, 0.45, 0.08) },
  { id: "q-itu-previa", short: "Infección urinaria previa", text: "¿Tuvo alguna infección urinaria antes?", help: "Diagnosticada por un médico con análisis de orina.", pYes: row(0.05, 0.05, 0.05, 0.05, 0.35, 0.05) },
];

export const JEV_TABLE_STATUS = "borrador generado, pendiente de validación clínica de Pablo" as const;
export const JEV_TABLE_HASH = sha256Hex(canonicalJson({ v: JEV_POLICY_VERSION, priors: JEV_PRIORS, bank: JEV_QUESTION_BANK.map((q) => ({ id: q.id, pYes: q.pYes, coreSlot: q.coreSlot ?? null })) }));

export interface JevBankAnswer {
  readonly questionId: string;
  readonly answer: JevAnswer;
  /** "relato": lo detectó el extractor determinístico en el texto libre; "pregunta": lo respondió el padre. */
  readonly source: "relato" | "pregunta";
}

export interface JevInput {
  readonly ageMonths: number;
  readonly status: string;
  readonly triggeredRuleIds: readonly string[];
  readonly canProceedToDiagnosis: boolean;
  readonly needsManualReview: boolean;
  /** Slots de seguridad abiertos (decisivos/condicionales, en conflicto o por confirmar), en el orden del motor. */
  readonly safetySlots: readonly FactSlotId[];
  readonly missingRequired: readonly FactSlotId[];
  readonly facts: readonly { readonly slot: FactSlotId; readonly value: number | boolean }[];
  readonly bankAnswers: readonly JevBankAnswer[];
}

export interface JevPosteriorEntry {
  readonly id: JevDiagnosisId;
  readonly label: string;
  readonly probability: number;
  readonly pruned: boolean;
}

export interface JevCandidate {
  readonly questionId: string;
  readonly short: string;
  readonly bits: number;
  /** Los 2 diagnósticos que más separa (por diferencia de P(sí|dx) entre los vivos). */
  readonly separates: readonly [string, string] | null;
  readonly coreSlot: FactSlotId | null;
}

export interface JevQuestionNode {
  readonly questionId: string;
  readonly short: string;
  readonly state: "answered" | "next" | "pruned" | "open";
  readonly bits: number | null;
  readonly answer: JevAnswer | null;
  readonly source: "relato" | "pregunta" | "protocolo" | null;
  readonly note: string;
}

export type JevStopReason = "tripped" | "low_information" | "confident" | "question_cap" | "no_questions" | "manual_review";

export interface JevDecision {
  readonly policyVersion: typeof JEV_POLICY_VERSION;
  readonly tableHash: string;
  readonly action: "urgent" | "ask" | "stop";
  /** Pregunta del banco elegida (ask por IG) o null. */
  readonly questionId: string | null;
  /** Slot del protocolo a preguntar (ask de seguridad u obligatorio, o pregunta del banco que sale de un slot). */
  readonly coreSlot: FactSlotId | null;
  readonly forced: "safety" | "required" | null;
  readonly stopReason: JevStopReason | null;
  readonly reason: string;
  readonly entropyBits: number;
  readonly candidates: readonly JevCandidate[];
  readonly posterior: readonly JevPosteriorEntry[];
  readonly questions: readonly JevQuestionNode[];
  readonly bankQuestionsAnswered: number;
  readonly counts: { readonly questionsTotal: number; readonly questionsAlive: number; readonly dxTotal: number; readonly dxAlive: number };
  readonly jevHash: string;
}

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (x: number) => Math.round(x * 100) + " %";

function entropy(p: Row): number {
  let h = 0;
  for (const id of DX_IDS) { const v = p[id]; if (v > 0) h -= v * Math.log2(v); }
  return h;
}
function normalize(p: Record<JevDiagnosisId, number>): Row {
  let s = 0;
  for (const id of DX_IDS) s += p[id];
  const out = {} as Record<JevDiagnosisId, number>;
  for (const id of DX_IDS) out[id] = s > 0 ? p[id] / s : 1 / DX_IDS.length;
  return out;
}
function update(p: Row, q: BankQuestion, yes: boolean): Row {
  const out = {} as Record<JevDiagnosisId, number>;
  for (const id of DX_IDS) out[id] = p[id] * (yes ? q.pYes[id] : 1 - q.pYes[id]);
  return normalize(out);
}
export function expectedInformationGain(p: Row, q: BankQuestion): number {
  let pYes = 0;
  for (const id of DX_IDS) pYes += p[id] * q.pYes[id];
  const h = entropy(p);
  const hAfter = pYes * entropy(update(p, q, true)) + (1 - pYes) * entropy(update(p, q, false));
  return Math.max(0, h - hAfter);
}

/** Respuesta implícita que dan los hechos del protocolo (ej. temperatura → fiebre sí/no). */
function coreAnswer(q: BankQuestion, facts: ReadonlyMap<FactSlotId, number | boolean>): JevAnswer | null {
  if (q.coreSlot !== "temperature_c") return null;
  const t = facts.get("temperature_c");
  return typeof t === "number" ? (t >= 38 ? "yes" : "no") : null;
}

/**
 * Diagnósticos aplicables a este paciente: mismas reglas que el catálogo cerrado del server (candidateDifferentials).
 * Bronquiolitis e infección urinaria solo < 24 meses; ITU, otitis y fiebre sin foco solo con fiebre (≥ 38 °C) si ya hay temperatura.
 */
export function jevEligible(id: JevDiagnosisId, ageMonths: number, temperatureC: number | null): boolean {
  const febrile = temperatureC === null ? true : temperatureC >= 38;
  if (id === "dx-bronquiolitis-leve") return ageMonths < 24;
  if (id === "dx-itu") return febrile && ageMonths < 24;
  if (id === "dx-otitis-media" || id === "dx-sindrome-febril-sin-foco") return febrile;
  return true;
}

export function jevPosterior(ageMonths: number, facts: JevInput["facts"], bankAnswers: readonly JevBankAnswer[]): Row {
  const factMap = new Map(facts.map((f) => [f.slot, f.value]));
  const t = factMap.get("temperature_c");
  const prior = JEV_PRIORS[ageBand(ageMonths)];
  const masked = {} as Record<JevDiagnosisId, number>;
  for (const id of DX_IDS) masked[id] = jevEligible(id, ageMonths, typeof t === "number" ? t : null) ? prior[id] : 0;
  let p: Row = normalize(masked);
  for (const q of JEV_QUESTION_BANK) {
    const a = coreAnswer(q, factMap) ?? lastAnswer(bankAnswers, q.id);
    if (a === "yes" || a === "no") p = update(p, q, a === "yes");
  }
  return p;
}

function lastAnswer(answers: readonly JevBankAnswer[], id: string): JevAnswer | null {
  let out: JevAnswer | null = null;
  for (const a of answers) if (a.questionId === id) out = a.answer;
  return out;
}
const sourceOf = (answers: readonly JevBankAnswer[], id: string) => {
  let out: "relato" | "pregunta" | null = null;
  for (const a of answers) if (a.questionId === id) out = a.source;
  return out;
};
const dxShort = (id: JevDiagnosisId) => JEV_DIAGNOSES.find((d) => d.id === id)!.short;

function separates(p: Row, q: BankQuestion): readonly [string, string] | null {
  const alive = DX_IDS.filter((id) => p[id] >= JEV_DX_PRUNE_PROBABILITY);
  let best: readonly [string, string] | null = null;
  let bestScore = 0;
  for (let i = 0; i < alive.length; i++) for (let j = i + 1; j < alive.length; j++) {
    const a = alive[i]!, b = alive[j]!;
    const score = Math.abs(q.pYes[a] - q.pYes[b]) * Math.sqrt(p[a] * p[b]);
    if (score > bestScore + 1e-12) { bestScore = score; best = q.pYes[a] >= q.pYes[b] ? [dxShort(a), dxShort(b)] : [dxShort(b), dxShort(a)]; }
  }
  return best;
}

/** Decisor puro de Jev. El piso de seguridad va primero y no se puede saltear. */
export function jevDecide(input: JevInput): JevDecision {
  const factMap = new Map(input.facts.map((f) => [f.slot, f.value]));
  const p = jevPosterior(input.ageMonths, input.facts, input.bankAnswers);
  const h = entropy(p);
  const posterior: JevPosteriorEntry[] = DX_IDS.map((id) => ({ id, label: JEV_DIAGNOSES.find((d) => d.id === id)!.label, probability: r6(p[id]), pruned: p[id] < JEV_DX_PRUNE_PROBABILITY }))
    .sort((a, b) => b.probability - a.probability || (a.id < b.id ? -1 : 1));
  const bankAnswered = JEV_QUESTION_BANK.filter((q) => !q.coreSlot && lastAnswer(input.bankAnswers, q.id) !== null).length;

  const open = JEV_QUESTION_BANK.filter((q) => coreAnswer(q, factMap) === null && lastAnswer(input.bankAnswers, q.id) === null && !(q.coreSlot && factMap.has(q.coreSlot)));
  const scored = open.map((q) => ({ q, bits: expectedInformationGain(p, q) }))
    .sort((a, b) => b.bits - a.bits || (a.q.id < b.q.id ? -1 : a.q.id > b.q.id ? 1 : 0));
  const candidates: JevCandidate[] = scored.slice(0, 3).map(({ q, bits }) => ({ questionId: q.id, short: q.short, bits: r6(bits), separates: separates(p, q), coreSlot: q.coreSlot ?? null }));
  const top = posterior[0]!;
  const maxBits = scored[0]?.bits ?? 0;

  let action: JevDecision["action"];
  let questionId: string | null = null;
  let coreSlot: FactSlotId | null = null;
  let forced: JevDecision["forced"] = null;
  let stopReason: JevStopReason | null = null;
  let reason: string;

  const igReason = (c: JevCandidate) => "Esta pregunta aporta " + r2(c.bits).toFixed(2).replace(".", ",") + " bits" + (c.separates ? ": separa " + c.separates[0] + " de " + c.separates[1] : "") + ". Es la que más baja la incertidumbre entre los diagnósticos que siguen vivos.";

  if (input.status === "tripped") {
    action = "urgent";
    stopReason = "tripped";
    reason = "El protocolo disparó una regla roja (" + (input.triggeredRuleIds.join(", ") || "urgencia") + "). Jev no puede anularla ni bajarla: se corta el interrogatorio y se escala.";
  } else if (input.safetySlots.length > 0) {
    action = "ask";
    coreSlot = input.safetySlots[0]!;
    forced = "safety";
    reason = "Pregunta de seguridad obligatoria: este dato todavía puede convertir el caso en urgencia. Va antes que cualquier pregunta diagnóstica, sin importar los bits.";
  } else if (input.needsManualReview && !input.canProceedToDiagnosis) {
    action = "stop";
    stopReason = "manual_review";
    reason = "Se agotó el presupuesto de turnos sin poder cerrar el caso con seguridad: queda para revisión manual del pediatra.";
  } else {
    const best = candidates[0];
    const confident = top.probability >= JEV_TOP_STOP_PROBABILITY;
    const lowInfo = !best || maxBits < JEV_IG_STOP_BITS;
    const capped = bankAnswered >= JEV_MAX_BANK_QUESTIONS;
    const wantsStop = confident || lowInfo || capped;
    const missingReq: readonly FactSlotId[] = input.missingRequired.filter((s) => s !== "age_months");
    if (missingReq.length > 0 && (wantsStop || !best || best.coreSlot === null || !missingReq.includes(best.coreSlot))) {
      // Obligatorio abierto: stop prohibido. Si la mejor pregunta por IG es justamente un obligatorio, va por IG.
      const reqCandidate = candidates.find((c) => c.coreSlot !== null && missingReq.includes(c.coreSlot));
      if (!wantsStop && best && best.coreSlot === null) {
        action = "ask"; questionId = best.questionId; reason = igReason(best);
      } else {
        action = "ask";
        coreSlot = reqCandidate?.coreSlot ?? missingReq[0]!;
        questionId = reqCandidate?.questionId ?? null;
        forced = "required";
        reason = "Pregunta obligatoria del protocolo: sin este dato no se puede cerrar el caso, así que Jev no puede dejar de preguntar todavía.";
      }
    } else if (!wantsStop && best) {
      action = "ask"; questionId = best.questionId; coreSlot = best.coreSlot; reason = igReason(best);
    } else {
      action = "stop";
      stopReason = confident ? "confident" : capped ? "question_cap" : best ? "low_information" : "no_questions";
      reason = confident
        ? "Deja de preguntar: " + top.label + " ya supera el " + pct(JEV_TOP_STOP_PROBABILITY) + " (" + pct(top.probability) + ") y no hay nada de seguridad pendiente."
        : capped
          ? "Deja de preguntar: llegó al tope de " + JEV_MAX_BANK_QUESTIONS + " preguntas diagnósticas para no cansar a la familia."
          : best
            ? "Deja de preguntar: la mejor pregunta que queda aporta " + r2(maxBits).toFixed(2).replace(".", ",") + " bits, menos que el umbral de " + String(JEV_IG_STOP_BITS).replace(".", ",") + " bits. Seguir preguntando casi no cambia el ranking."
            : "Deja de preguntar: ya no quedan preguntas en el banco.";
      reason += " Todos los obligatorios están completos: le pasa toda la información al LLM.";
    }
  }

  const chosen = action === "ask" ? questionId : null;
  const questions: JevQuestionNode[] = JEV_QUESTION_BANK.map((q) => {
    const core = coreAnswer(q, factMap);
    const ans = core ?? lastAnswer(input.bankAnswers, q.id);
    const bits = scored.find((s) => s.q.id === q.id)?.bits ?? null;
    if (ans !== null) {
      const src = core !== null ? "protocolo" : sourceOf(input.bankAnswers, q.id);
      return { questionId: q.id, short: q.short, state: "answered", bits: null, answer: ans, source: src, note: (ans === "yes" ? "Sí" : ans === "no" ? "No" : "No sé") + (src === "relato" ? " · del relato" : src === "protocolo" ? " · del dato medido" : "") };
    }
    if (q.id === chosen) return { questionId: q.id, short: q.short, state: "next", bits: r6(bits ?? 0), answer: null, source: null, note: "★ Elegida por Jev · " + r2(bits ?? 0).toFixed(2).replace(".", ",") + " bits" };
    if (bits !== null && bits < JEV_QUESTION_PRUNE_BITS) return { questionId: q.id, short: q.short, state: "pruned", bits: r6(bits), answer: null, source: null, note: "✂ Ya no separa los diagnósticos que quedan" };
    return { questionId: q.id, short: q.short, state: "open", bits: bits === null ? null : r6(bits), answer: null, source: null, note: bits === null ? "Sin dato" : r2(bits).toFixed(2).replace(".", ",") + " bits" };
  });
  const counts = {
    questionsTotal: JEV_QUESTION_BANK.length,
    questionsAlive: questions.filter((q) => q.state === "open" || q.state === "next").length,
    dxTotal: DX_IDS.length,
    dxAlive: posterior.filter((d) => !d.pruned).length,
  };
  const body = {
    policyVersion: JEV_POLICY_VERSION, tableHash: JEV_TABLE_HASH, action, questionId, coreSlot, forced, stopReason, reason,
    entropyBits: r6(h), candidates, posterior, questions, bankQuestionsAnswered: bankAnswered, counts,
  };
  return { ...body, jevHash: sha256Hex(canonicalJson(body)) };
}

/** Banco → texto: patrones determinísticos en español rioplatense para el relato libre (por cláusula, con negación). */
const SYMPTOM_PATTERNS: readonly { readonly id: string; readonly re: RegExp }[] = [
  { id: "q-oido", re: /(tironea|tira|toca|agarra|frota)\w*\s+(de\s+)?(la\s+|las\s+)?oreja|dolor\s+de\s+o[ií]do|duele\s+(el\s+)?o[ií]do|otalgia/i },
  { id: "q-silbido", re: /silb\w*|chill\w*\s+(en\s+)?(el\s+)?pecho|sibilan\w*|suena\s+el\s+pecho/i },
  { id: "q-mocos", re: /moco|nariz\s+tapada|congesti[oó]n|resfr[ií]/i },
  { id: "q-tos", re: /(?<!\p{L})tos(e|er|iendo|i[oó])?(?!\p{L})/iu },
  { id: "q-oido-supura", re: /(sale|supura|chorrea)\w*\s+(\w+\s+){0,2}(del?\s+)?o[ií]do|pus\s+(en|del?)\s+(el\s+)?o[ií]do/i },
  { id: "q-garganta", re: /garganta|cuesta\s+tragar/i },
  { id: "q-ojos", re: /ojos?\s+rojos?|laga[ñn]a|conjuntivitis/i },
  { id: "q-vomitos", re: /v[oó]mit\w*|vomit\w*/i },
  { id: "q-diarrea", re: /diarrea|caca\s+l[ií]quida/i },
  { id: "q-dolor-panza", re: /duele\s+(la\s+)?panza|dolor\s+de\s+panza/i },
  { id: "q-guarderia", re: /\bva\s+al\s+jard[ií]n|guarder[ií]a/i },
  { id: "q-pis", re: /pis\s+(con\s+)?olor|olor\s+(muy\s+)?(fuerte\s+)?(del?\s+)?(pis|pa[ñn]al)|(arde|duele|llora|queja)\w*\s+(\w+\s+){0,2}(al\s+)?(orinar|hacer\s+pis)/i },
];
/** Cláusulas sobre otras personas (contactos): no se usan como síntomas del paciente. */
const OTHER_PERSON = /(?<!\p{L})(herman[oa]s?|mam[aá]|pap[aá]|abuel[oa]s?|prim[oa]s|(el|la|su|un|una|mi)\s+prim[oa]|compa[ñn]er[oa]s?|compas?|todos\s+en\s+casa|alguien)(?!\p{L})/iu;
/** Lugares (jardín/guardería) solo cuentan como contacto si describen a otros: «en el jardín hay muchos resfriados». */
const PLACE_CONTACT = /(?<!\p{L})(jard[ií]n|guarder[ií]a)(?!\p{L})[^]*(?<!\p{L})(hay|est[aá]n|andan?|varios|muchos|todos|chicos|nenes)(?!\p{L})|(?<!\p{L})(hay|est[aá]n|andan?|varios|muchos|todos)(?!\p{L})[^]*(?<!\p{L})(jard[ií]n|guarder[ií]a)(?!\p{L})/iu;
const CONTACT_ILL = /(resfr|tos|engripad|bronquiolitis|mocos)/i;
const PATIENT = /(?<!\p{L})(mi\s+hij[oa]|el\s+beb[eé]|la\s+beba|el\s+nene|la\s+nena|[eé]l\s+tiene|ella\s+tiene)(?!\p{L})/iu;
/** Negación del síntoma mismo («no tiene tos», «sin mocos»), no de otra cosa («no puede dormir por la tos»). */
const NEGATED_BEFORE = /(?<!\p{L})(no|sin|nunca|tampoco|ni)\s+((tiene|tuvo|hay|presenta|hace|se|le|lo|la)\s+){0,2}(nada\s+de\s+)?(la\s+|el\s+|los\s+|las\s+)?$/iu;
const NEGATION = /(?<!\p{L})(no|sin|nunca|tampoco|ni)(?!\p{L})/iu;

export function extractBankAnswersFromText(text: string): JevBankAnswer[] {
  // Oraciones → cláusulas; dentro de una oración, el sujeto «otra persona» se hereda («el hermano está resfriado y tiene tos»).
  const clauses: { text: string; other: boolean }[] = [];
  for (const sentence of text.split(/(?<!\d)\.|\.(?!\d)|[;!?\n]+/)) {
    let other = false;
    for (const raw of sentence.split(/(?<!\d),|,(?!\d)|\s+y\s+|\s+pero\s+/i)) {
      const c = raw.trim();
      if (!c) continue;
      if (OTHER_PERSON.test(c) || PLACE_CONTACT.test(c)) other = true;
      else if (PATIENT.test(c)) other = false;
      clauses.push({ text: c, other });
    }
  }
  const found = new Map<string, JevAnswer | "ambiguous">();
  const put = (id: string, a: JevAnswer) => {
    const prev = found.get(id);
    found.set(id, prev === undefined || prev === a ? a : "ambiguous");
  };
  for (const { text: c, other } of clauses) {
    if (other) {
      if (CONTACT_ILL.test(c)) put("q-contactos", NEGATION.test(c) ? "no" : "yes");
      continue;
    }
    for (const p of SYMPTOM_PATTERNS) {
      const m = p.re.exec(c);
      if (!m) continue;
      put(p.id, NEGATED_BEFORE.test(c.slice(0, m.index)) ? "no" : "yes");
    }
    if (/fiebre|temperatura|\b3[89]([.,]\d)?\b|\b40\b/i.test(c)) {
      if (/(hace|desde\s+hace)\s+(3|4|5|6|7|tres|cuatro|cinco|seis|siete)\s+d[ií]as/i.test(c)) put("q-dias-fiebre", "yes");
      else if (/desde\s+(ayer|hoy|anoche|esta\s+ma[ñn]ana)|hace\s+(1|2|un|uno|dos)\s+d[ií]as?/i.test(c)) put("q-dias-fiebre", "no");
    }
  }
  const out: JevBankAnswer[] = [];
  for (const [id, a] of found) if (a !== "ambiguous") out.push({ questionId: id, answer: a, source: "relato" });
  return out;
}

export function jevQuestion(id: string): BankQuestion | null {
  return JEV_QUESTION_BANK.find((q) => q.id === id) ?? null;
}
