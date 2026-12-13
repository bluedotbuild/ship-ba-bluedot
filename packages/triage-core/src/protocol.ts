import { slotValueIssue, type FactSlotId, type ProtocolRef } from "@upa/contracts";
import { canonicalJson } from "./canonical";
import { slotsInCondition } from "./conditions";
import { sha256Hex } from "./sha256";
import type { Condition, ProtocolRule, ProtocolSlot, ProtocolThresholds, TriageProtocol } from "./types";

/**
 * BORRADOR pendiente de validación clínica por el Dr. Pablo Alfaro.
 * Protocolo pediátrico fiebre / respiratorio / neurológico / deshidratación para la demo de Ship BA.
 * Un match no es un diagnóstico: solo decide si el caso escala (B_URGENT) o pasa al pediatra (C_READY_FOR_DX).
 */
export const PROTOCOL_ID = "pediatric-fever-respiratory";
export const PROTOCOL_BASE_VERSION = "1.0.0-shipba.2026-12-13";
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.75;

export const URGENT_GUIDANCE =
  "Esto puede ser una urgencia. Llamá al 107 o al 911, o andá a la guardia más cercana ahora.";

export const DEFAULT_THRESHOLDS: ProtocolThresholds = Object.freeze({
  feverThresholdC: 38.0,
  neonatalAgeMonths: 3,
  tachypneaUnder12mRpm: 60,
  tachypnea12to60mRpm: 40,
  tachypneaFrom60mRpm: 30,
  anuriaHours: 8,
  bradypneaRpm: 10,
});

const SLOTS: readonly ProtocolSlot[] = [
  { id: "age_months", kind: "number", tier: "required", critical: true, unit: "meses", label: "Edad", question: "¿Cuántos meses tiene?" },
  { id: "temperature_c", kind: "number", tier: "required", critical: true, unit: "°C", label: "Temperatura", question: "¿Cuánto marcó el termómetro, en grados?" },
  { id: "respiratory_rate", kind: "number", tier: "required", critical: true, unit: "rpm", label: "Frecuencia respiratoria", question: "Con el bebé tranquilo, contá cuántas veces respira en un minuto. ¿Cuántas fueron?" },
  { id: "intercostal_retractions", kind: "boolean", tier: "required", critical: true, unit: null, label: "Tiraje intercostal", question: "Cuando respira, ¿se le hunden las costillas o la piel entre las costillas?" },
  { id: "seizure", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Convulsión", question: "¿Tuvo una convulsión (se puso rígido, se sacudió o dejó de responder)?" },
  { id: "cyanosis", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Cianosis", question: "¿Se le ponen azules los labios, la lengua o la piel?" },
  { id: "feeding_refusal_or_lethargy", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Rechazo del alimento / letargia", question: "¿Rechaza el alimento, o lo ves muy decaído y te cuesta despertarlo?" },
  { id: "grunting", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Quejido", question: "¿Hace un quejido cada vez que saca el aire?" },
  { id: "nasal_flaring", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Aleteo nasal", question: "Cuando toma aire, ¿se le abren mucho las alas de la nariz?" },
  { id: "circulation_abnormal", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Piel pálida o marmolada", question: "¿Lo ves muy pálido, marmolado o con la piel manchada?" },
  { id: "appearance_abnormal", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Apariencia alterada", question: "¿Lo ves poco reactivo, con la mirada perdida o que no se consuela?" },
  { id: "nonblanching_rash", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Manchas que no se borran", question: "¿Tiene manchitas que no se borran al apretarlas con un vaso?" },
  { id: "hours_without_urine", kind: "number", tier: "reported", critical: true, unit: "horas", label: "Horas sin orinar", question: "¿Hace cuántas horas que no hace pis?" },
  { id: "dry_mouth", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Boca seca", question: "¿Tiene la boca y la lengua secas?" },
  { id: "no_tears", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Llanto sin lágrimas", question: "Cuando llora, ¿lo hace sin lágrimas?" },
  { id: "persistent_vomiting", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Vómitos persistentes", question: "¿Vomita todo lo que toma?" },
  { id: "fluid_refusal", kind: "boolean", tier: "reported", critical: true, unit: null, label: "Rechazo de líquidos", question: "¿Rechaza los líquidos o no puede tomar?" },
];

const isTrue = (slot: FactSlotId): Condition => ({ type: "comparison", slot, op: "eq", value: true });
const atLeast = (slot: FactSlotId, value: number): Condition => ({ type: "comparison", slot, op: "gte", value });
const ageBand = (minMonths: number, maxMonths: number | null): Condition => ({ type: "age_band", minMonths, maxMonths });
const all = (...of: Condition[]): Condition => ({ type: "all", of });
const any = (...of: Condition[]): Condition => ({ type: "any", of });

const AIEPI = "OPS/OMS AIEPI — signos generales de peligro (convulsiones, letargia, no puede beber o tomar el pecho, vomita todo)";
const NICE_RED = "NICE NG143 «Fever in under 5s» (2019, act. 2021) — tabla semáforo, signos rojos";
const SAP_BRONQ = "SAP — Consenso de bronquiolitis (Arch Argent Pediatr 2015) y AIEPI: tiraje = dificultad respiratoria grave";

function buildRules(t: ProtocolThresholds): ProtocolRule[] {
  const rules: Omit<ProtocolRule, "priority" | "branch">[] = [
    {
      id: "SEIZURE_ACTIVE_OR_RECENT",
      reason: "Convulsión activa o reciente (rigidez, sacudidas o pérdida de respuesta).",
      citation: AIEPI + "; NICE NG143: convulsión con fiebre requiere evaluación presencial urgente",
      when: isTrue("seizure"),
    },
    { id: "RESP_CYANOSIS", reason: "Color azulado en labios, lengua o piel.", citation: AIEPI + "; " + NICE_RED + " (piel/labios azules)", when: isTrue("cyanosis") },
    {
      id: "RESP_BRADYPNEA_OR_APNEA",
      reason: "Frecuencia respiratoria de " + t.bradypneaRpm + " rpm o menos (respira muy lento o hace pausas / apnea).",
      citation: "NICE NG9 1.2.1 (apnea = derivación inmediata); borrador Upa: FR ≤ " + t.bradypneaRpm + " rpm a cualquier edad, pendiente de firma",
      when: { type: "comparison", slot: "respiratory_rate", op: "lte", value: t.bradypneaRpm },
    },
    {
      id: "NEURO_LETHARGY_OR_FEEDING_REFUSAL",
      reason: "Rechaza el alimento o está letárgico (cuesta despertarlo).",
      citation: AIEPI,
      when: isTrue("feeding_refusal_or_lethargy"),
    },
    {
      id: "FEVER_NEONATAL",
      reason: "Fiebre de " + t.feverThresholdC.toFixed(1) + " °C o más en un bebé de menos de " + t.neonatalAgeMonths + " meses.",
      citation: NICE_RED + ": edad < 3 meses con temperatura ≥ 38 °C",
      when: all(ageBand(0, t.neonatalAgeMonths), atLeast("temperature_c", t.feverThresholdC)),
    },
    { id: "RESP_RETRACTIONS", reason: "Tiraje intercostal: se le hunden las costillas o la piel entre las costillas al respirar.", citation: SAP_BRONQ + "; " + NICE_RED + " (tiraje moderado/grave)", when: isTrue("intercostal_retractions") },
    { id: "RESP_GRUNTING", reason: "Quejido espiratorio.", citation: NICE_RED + " (quejido)", when: isTrue("grunting") },
    { id: "RESP_NASAL_FLARING", reason: "Aleteo nasal al respirar.", citation: NICE_RED + " / AIEPI (aleteo nasal)", when: isTrue("nasal_flaring") },
    {
      id: "RESP_TACHYPNEA_UNDER_12M",
      reason: "Frecuencia respiratoria de " + t.tachypneaUnder12mRpm + " rpm o más en un menor de 12 meses.",
      citation: "OMS — umbral de 60 rpm (respiración rápida del lactante pequeño); corte del borrador Upa para < 12 meses, pendiente de firma",
      when: all(ageBand(0, 12), atLeast("respiratory_rate", t.tachypneaUnder12mRpm)),
    },
    {
      id: "RESP_TACHYPNEA_12_TO_60M",
      reason: "Frecuencia respiratoria de " + t.tachypnea12to60mRpm + " rpm o más entre 12 y 59 meses.",
      citation: "OMS/AIEPI — respiración rápida de 1 a 5 años: ≥ 40 rpm",
      when: all(ageBand(12, 60), atLeast("respiratory_rate", t.tachypnea12to60mRpm)),
    },
    {
      id: "RESP_TACHYPNEA_FROM_60M",
      reason: "Frecuencia respiratoria de " + t.tachypneaFrom60mRpm + " rpm o más desde los 5 años.",
      citation: "Borrador Upa — corte provisorio > 5 años, pendiente de firma clínica",
      when: all(ageBand(60, null), atLeast("respiratory_rate", t.tachypneaFrom60mRpm)),
    },
    { id: "CIRC_PALE_MOTTLED", reason: "Piel muy pálida, marmolada o manchada.", citation: NICE_RED + " (pálido/marmolado/ceniciento)", when: isTrue("circulation_abnormal") },
    { id: "APPEARANCE_ABNORMAL", reason: "Apariencia alterada: poco reactivo, mirada perdida o no se consuela.", citation: NICE_RED + " (no responde a estímulos sociales)", when: isTrue("appearance_abnormal") },
    {
      id: "DEHYDRATION_SEVERE",
      reason: "Deshidratación severa: " + t.anuriaHours + " h o más sin orinar, boca seca con llanto sin lágrimas, o vómitos persistentes con rechazo de líquidos.",
      citation: "OPS/OMS AIEPI — clasificación de deshidratación grave; corte de horas sin orinar del borrador Upa",
      when: any(
        atLeast("hours_without_urine", t.anuriaHours),
        all(isTrue("dry_mouth"), isTrue("no_tears")),
        all(isTrue("persistent_vomiting"), isTrue("fluid_refusal")),
      ),
    },
    { id: "RASH_NONBLANCHING", reason: "Manchas que no se borran al apretar (petequias/púrpura).", citation: NICE_RED + " (exantema que no blanquea)", when: isTrue("nonblanching_rash") },
  ];
  return rules.map((rule, index) => ({ ...rule, priority: index + 1, branch: "B_URGENT" as const }));
}

const THRESHOLD_KEYS = Object.keys(DEFAULT_THRESHOLDS) as (keyof ProtocolThresholds)[];

function sameThresholds(a: ProtocolThresholds, b: ProtocolThresholds): boolean {
  return THRESHOLD_KEYS.every((key) => a[key] === b[key]);
}

/** Protocolo con umbrales (Protocol Hot-Swap). Si cambia algún umbral, cambia la versión y el hash. */
export function buildPediatricProtocol(overrides: Partial<ProtocolThresholds> = {}): TriageProtocol {
  const thresholds: ProtocolThresholds = Object.freeze({ ...DEFAULT_THRESHOLDS, ...overrides });
  for (const key of THRESHOLD_KEYS) {
    const value = thresholds[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      throw new Error("Umbral inválido: " + key + " = " + String(value));
    }
  }
  if (thresholds.neonatalAgeMonths > 12) throw new Error("neonatalAgeMonths no puede superar 12");
  // Umbrales dentro del dominio fisiológico de contracts: nunca un contrafactual imposible (ej. 169 h sin orinar).
  const inRange = (key: keyof ProtocolThresholds, slot: FactSlotId) => {
    if (slotValueIssue(slot, thresholds[key]) !== null) throw new Error("Umbral fuera de rango fisiológico: " + key + " = " + thresholds[key]);
  };
  inRange("feverThresholdC", "temperature_c");
  inRange("tachypneaUnder12mRpm", "respiratory_rate");
  inRange("tachypnea12to60mRpm", "respiratory_rate");
  inRange("tachypneaFrom60mRpm", "respiratory_rate");
  inRange("anuriaHours", "hours_without_urine");
  if (thresholds.bradypneaRpm >= thresholds.tachypneaFrom60mRpm) throw new Error("bradypneaRpm debe ser menor que los cortes de taquipnea");
  const version = sameThresholds(thresholds, DEFAULT_THRESHOLDS)
    ? PROTOCOL_BASE_VERSION
    : PROTOCOL_BASE_VERSION + "+hotswap." + sha256Hex(canonicalJson(thresholds)).slice(0, 8);
  const protocol: TriageProtocol = {
    id: PROTOCOL_ID,
    version,
    name: "Borrador: triage pediátrico fiebre / respiratorio / neurológico / deshidratación",
    draftPendingClinicalReview: true,
    thresholds,
    slots: SLOTS,
    rules: buildRules(thresholds),
  };
  validateProtocol(protocol);
  return deepFreeze(protocol);
}

/** Congela recursivamente: un protocolo publicado no se puede mutar después de calcular su SHA-256. */
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

const verifiedFrozen = new WeakSet<object>();

function isDeepFrozen(value: unknown): boolean {
  if (!value || typeof value !== "object") return true;
  if (!Object.isFrozen(value)) return false;
  return Object.keys(value).every((key) => isDeepFrozen((value as Record<string, unknown>)[key]));
}

/** true si el protocolo está congelado en profundidad (irreversible: se memoriza). Solo esos se cachean. */
export function isDeepFrozenProtocol(protocol: TriageProtocol): boolean {
  if (verifiedFrozen.has(protocol)) return true;
  const frozen = isDeepFrozen(protocol);
  if (frozen) verifiedFrozen.add(protocol);
  return frozen;
}

/** Validación estructural liviana (sin Zod en el camino caliente). Tira Error si el protocolo se contradice. */
export function validateProtocol(protocol: TriageProtocol): void {
  const kinds = new Map<FactSlotId, ProtocolSlot["kind"]>();
  for (const slot of protocol.slots) {
    if (kinds.has(slot.id)) throw new Error("Slot duplicado: " + slot.id);
    kinds.set(slot.id, slot.kind);
  }
  if (kinds.get("age_months") !== "number") throw new Error("age_months debe ser un slot numérico");
  const ruleIds = new Set<string>();
  let lastPriority = 0;
  for (const rule of protocol.rules) {
    if (ruleIds.has(rule.id)) throw new Error("Regla duplicada: " + rule.id);
    ruleIds.add(rule.id);
    if (rule.priority <= lastPriority) throw new Error("Reglas fuera de orden de prioridad: " + rule.id);
    lastPriority = rule.priority;
    for (const slot of slotsInCondition(rule.when)) {
      if (!kinds.has(slot)) throw new Error("La regla " + rule.id + " usa un slot que el protocolo no define: " + slot);
    }
    checkKinds(rule.id, rule.when, kinds);
  }
}

function checkKinds(ruleId: string, c: Condition, kinds: ReadonlyMap<FactSlotId, ProtocolSlot["kind"]>): void {
  if (c.type === "comparison") {
    const kind = kinds.get(c.slot);
    if (kind !== typeof c.value) throw new Error("Tipo incompatible en " + ruleId + ": " + c.slot);
    if (typeof c.value === "boolean" && c.op !== "eq") throw new Error("Booleanos solo con eq en " + ruleId);
  } else if (c.type === "all" || c.type === "any") {
    if (c.of.length === 0) throw new Error("Condición vacía en " + ruleId);
    c.of.forEach((child) => checkKinds(ruleId, child, kinds));
  }
}

/** Protocolo por defecto (umbrales del borrador). */
export const PEDIATRIC_PROTOCOL: TriageProtocol = buildPediatricProtocol();

const shaCache = new WeakMap<TriageProtocol, string>();

/**
 * SHA-256 del JSON canónico del protocolo completo (slots, reglas, umbrales, citas).
 * Solo se cachea si el protocolo está congelado en profundidad: uno mutable se rehashea siempre (nunca un digest viejo).
 */
export function protocolSha256(protocol: TriageProtocol): string {
  const cached = shaCache.get(protocol);
  if (cached) return cached;
  const sha = sha256Hex(canonicalJson(protocol));
  if (isDeepFrozenProtocol(protocol)) shaCache.set(protocol, sha);
  return sha;
}

/** "id@version": lo que entra al hash de decisión. */
export function protocolVersionTag(protocol: TriageProtocol): string {
  return protocol.id + "@" + protocol.version;
}

export function protocolRef(protocol: TriageProtocol): ProtocolRef {
  return {
    id: protocol.id,
    version: protocol.version,
    sha256: protocolSha256(protocol),
    draftPendingClinicalReview: protocol.draftPendingClinicalReview,
  };
}
