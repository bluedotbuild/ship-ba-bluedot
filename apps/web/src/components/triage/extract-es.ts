import type { FactSlotId, SlotObservation } from "@upa/contracts";

/** Hecho extraído antes de sellarlo con el turno (id, turnId y observedAt los pone la sesión). */
export interface ObservationDraft {
  readonly slot: FactSlotId;
  readonly value: number | boolean;
  readonly confidence: number;
  readonly quote: string | null;
  readonly source: SlotObservation["source"];
}

const normalize = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

interface BoolPattern {
  readonly slot: FactSlotId;
  /** Frases que afirman explícitamente que el signo NO está (se evalúan primero). */
  readonly neg: readonly RegExp[];
  /** Frases que afirman el signo. Si hay una negación inmediatamente antes, cuenta como false. */
  readonly pos: readonly RegExp[];
}

const BOOL_PATTERNS: readonly BoolPattern[] = [
  { slot: "intercostal_retractions", neg: [/sin tiraje/, /no (?:se le )?hunden?/, /no tiene tiraje/, /sube y baja parejo/], pos: [/tiraje/, /se le hunden? (?:las costillas|el pecho|la piel)/, /hunden? (?:entre )?las costillas/] },
  { slot: "nasal_flaring", neg: [/sin aleteo/], pos: [/aleteo/, /(?:se le abren|abre) (?:mucho )?las alas de la nariz/] },
  { slot: "grunting", neg: [/sin quejido/], pos: [/quejido/, /se queja (?:al|cuando) (?:respira|saca el aire)/] },
  { slot: "cyanosis", neg: [/sin cianosis/], pos: [/(?:labios|lengua|piel|boca|cara) (?:azul|morad)/, /se (?:pone|puso) (?:azul|morad)/, /cianosis|cianotic/] },
  { slot: "seizure", neg: [/sin convulsion/], pos: [/convuls/, /se puso rigid/, /se sacudi/] },
  { slot: "feeding_refusal_or_lethargy", neg: [/come bien/, /toma bien (?:el pecho|la mamadera|la teta)/], pos: [/rechaza (?:el )?(?:alimento|pecho|la mamadera|la teta)/, /no quiere (?:comer|tomar el pecho|la mamadera|la teta)/, /letargic/, /cuesta despertarl/, /muy dormid/, /muy decaid/] },
  { slot: "appearance_abnormal", neg: [], pos: [/mirada perdida/, /no se consuela/, /poco reactiv/] },
  { slot: "circulation_abnormal", neg: [], pos: [/muy palid/, /marmolad/, /piel manchada/] },
  { slot: "nonblanching_rash", neg: [], pos: [/petequia/, /manchas? que no se borra/] },
  { slot: "dry_mouth", neg: [/no tiene la boca seca/], pos: [/boca seca/, /lengua seca/] },
  { slot: "no_tears", neg: [/llora con lagrimas/], pos: [/sin lagrimas/, /no le salen lagrimas/] },
  { slot: "persistent_vomiting", neg: [/sin vomitos/], pos: [/vomita todo/, /vomitos persistentes/, /no para de vomitar/] },
  { slot: "fluid_refusal", neg: [], pos: [/no quiere tomar (?:nada|agua|liquidos?)/, /rechaza (?:los )?liquidos/, /no puede tomar/] },
];

/** Negación pegada al signo («no convulsionó», «sin petequias»): dato confiable. */
const NEGATION_ADJACENT = /\b(?:no|nunca|tampoco|ni|sin)\s+$/;
/** Negación a 1–2 palabras («no tuvo convulsiones»): puede negar otra cosa → solo con confirmación. «sin» nunca se estira. */
const NEGATION_NEAR = /\b(?:no|nunca|tampoco|ni)\s+(?:\S+\s+){1,2}$/;
/** Límite de cláusula: puntuación o conectores adversativos/copulativos. */
const CLAUSE_BREAK = /[.;,:!?]|\b(?:pero|aunque|y|e|o|ahora|despues)\b/g;

/** Confianza para datos ambiguos: menor al umbral (0,75) → el motor exige confirmación antes de decidir. */
const AMBIGUOUS_CONFIDENCE = 0.6;

function clauseStart(t: string, index: number): number {
  let start = 0;
  for (const m of t.slice(0, index).matchAll(CLAUSE_BREAK)) start = m.index + m[0].length;
  return start;
}

/** "adjacent" | "near" | null, siempre dentro de la misma cláusula. */
function negationOf(t: string, index: number): "adjacent" | "near" | null {
  const before = t.slice(clauseStart(t, index), index);
  if (NEGATION_ADJACENT.test(before)) return "adjacent";
  if (NEGATION_NEAR.test(before)) return "near";
  return null;
}

function quoteOf(t: string, index: number, length: number): string {
  return t.slice(Math.max(0, index), Math.min(t.length, index + length)).trim();
}

/**
 * Extractor determinístico de español rioplatense (sin LLM ni API key): convierte el relato libre del padre en
 * observaciones del canal confiable (ruleFacts). Es deliberadamente conservador: si no está claro, no extrae.
 * Las citas se toman del texto normalizado (minúsculas, sin tildes): así los índices de los matches nunca se desalinean.
 */
export function extractFactsEs(text: string): ObservationDraft[] {
  const t = normalize(text);
  const out = new Map<FactSlotId, ObservationDraft>();
  const consumed: [number, number][] = [];
  const numeric = new Map<FactSlotId, ObservationDraft[]>();
  const addNum = (d: ObservationDraft) => numeric.set(d.slot, [...(numeric.get(d.slot) ?? []), d]);

  // Frecuencia respiratoria: "52 rpm", "36 respiraciones por minuto", "12 respiraciones en/cada 15 segundos" → 48 rpm.
  // "veces" solo cuenta con ventana explícita (nunca "tosió 20 veces"); una cuenta sin ventana entra con confirmación.
  const RR = /(\d{1,3})\s*(?:respiraciones|resp\b|rpm|veces(?=\s*(?:por minuto|x minuto|\/min|(?:en|cada)\s*\d)))(\s*(?:por minuto|x minuto|\/min))?(?:\s*(?:en|cada)\s*(\d{1,2})\s*(?:segundos|seg|s)\b)?/g;
  for (const m of t.matchAll(RR)) {
    const n = Number(m[1]);
    const windowS = m[3] ? Number(m[3]) : null;
    if (windowS !== null && windowS <= 0) continue;
    const v = windowS ? Math.round((n * 60) / windowS) : n;
    const explicitRate = /rpm/.test(m[0]) || Boolean(m[2]) || windowS !== null;
    if (v >= 0 && v <= 140) addNum({ slot: "respiratory_rate", value: v, confidence: explicitRate ? 0.9 : AMBIGUOUS_CONFIDENCE, quote: quoteOf(t, m.index, m[0].length), source: "parent_text" });
    consumed.push([m.index, m.index + m[0].length]);
  }
  // Horas sin orinar: "10 horas sin hacer pis", "no hace pis hace 9 h".
  for (const m of t.matchAll(/(\d{1,3})\s*(?:h|hs|horas?)\s*sin\s*(?:hacer\s*)?(?:pis|orinar)|no (?:hace pis|orina) (?:desde )?hace (\d{1,3})\s*(?:h|hs|horas?)/g)) {
    const v = Number(m[1] ?? m[2]);
    if (v >= 0 && v <= 168) addNum({ slot: "hours_without_urine", value: v, confidence: 0.9, quote: quoteOf(t, m.index, m[0].length), source: "parent_text" });
    consumed.push([m.index, m.index + m[0].length]);
  }
  // Números que NO son temperatura (meses, kg, días…).
  for (const m of t.matchAll(/\d+(?:[.,]\d+)?\s*(?:meses|mes|kg|kilos|dias|anos|semanas|ml|mg)\b/g)) consumed.push([m.index, m.index + m[0].length]);

  // Temperatura: 34–43 con decimal, o con unidad / palabra de contexto cerca.
  for (const m of t.matchAll(/(?<![\d.,])(3[4-9]|4[0-3])(?:[.,](\d))?(?![\d])(\s*(?:°|º|grados))?/g)) {
    const start = m.index;
    if (consumed.some(([a, b]) => start >= a && start < b)) continue;
    const before = t.slice(Math.max(0, start - 24), start);
    const hasCue = Boolean(m[2]) || Boolean(m[3]) || /(?:fiebre|temperatura|marco|termometro|tiene|de)\s*(?:de\s*)?$/.test(before);
    if (!hasCue) continue;
    const v = Number(m[1] + (m[2] ? "." + m[2] : ""));
    addNum({ slot: "temperature_c", value: v, confidence: 0.9, quote: quoteOf(t, start, m[0].length), source: "parent_text" });
  }

  // Varios valores distintos para el mismo slot ("tenía 37,2, ahora 38,6"): no se adivina la temporalidad.
  // Se toma el MÁS adverso (máximo) con confianza baja → el motor pide confirmación antes de cerrar.
  for (const [slot, ds] of numeric) {
    const values = [...new Set(ds.map((d) => d.value as number))];
    const worst = ds.reduce((a, b) => ((b.value as number) > (a.value as number) ? b : a));
    out.set(slot, values.length > 1 ? { ...worst, confidence: AMBIGUOUS_CONFIDENCE, quote: "valores distintos: " + values.join(" / ") } : worst);
  }

  for (const p of BOOL_PATTERNS) {
    let positive: ObservationDraft | null = null;
    let negative: ObservationDraft | null = null;
    // Frases de negación explícitas («sin tiraje», «no tiene tiraje») primero: son las más confiables.
    for (const r of p.neg) {
      const m = t.match(r);
      if (m && m.index !== undefined) negative ??= { slot: p.slot, value: false, confidence: 0.9, quote: quoteOf(t, m.index, m[0].length), source: "parent_text" };
    }
    for (const r of p.pos) {
      for (const m of t.matchAll(new RegExp(r.source, "g"))) {
        const q = quoteOf(t, m.index, m[0].length);
        const neg = negationOf(t, m.index);
        if (neg === null) positive ??= { slot: p.slot, value: true, confidence: 0.9, quote: q, source: "parent_text" };
        else negative ??= { slot: p.slot, value: false, confidence: neg === "adjacent" ? 0.9 : AMBIGUOUS_CONFIDENCE, quote: "no " + q, source: "parent_text" };
      }
    }
    // Seguridad: la afirmación de un signo de alarma nunca la tapa una negación. Si hay ambas → confirmación.
    if (positive) out.set(p.slot, negative ? { ...positive, confidence: AMBIGUOUS_CONFIDENCE, quote: "contradictorio: «" + positive.quote + "» / «" + negative.quote + "»" } : positive);
    else if (negative) out.set(p.slot, negative);
  }
  return [...out.values()];
}
