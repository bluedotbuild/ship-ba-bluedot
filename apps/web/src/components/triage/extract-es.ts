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

const NEGATION_BEFORE = /\b(?:no|nunca|tampoco|ni)\s+(?:\S+\s+){0,2}$/;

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
  const put = (d: ObservationDraft) => { if (!out.has(d.slot)) out.set(d.slot, d); };

  // Frecuencia respiratoria explícita: "36 respiraciones", "52 rpm", "40 veces por minuto".
  for (const m of t.matchAll(/(\d{1,3})\s*(?:respiraciones|resp\b|rpm|veces por minuto)/g)) {
    const v = Number(m[1]);
    if (v >= 0 && v <= 140) put({ slot: "respiratory_rate", value: v, confidence: 0.9, quote: quoteOf(t, m.index, m[0].length), source: "parent_text" });
    consumed.push([m.index, m.index + m[0].length]);
  }
  // Horas sin orinar: "10 horas sin hacer pis", "no hace pis hace 9 h".
  for (const m of t.matchAll(/(\d{1,3})\s*(?:h|hs|horas?)\s*sin\s*(?:hacer\s*)?(?:pis|orinar)|no (?:hace pis|orina) (?:desde )?hace (\d{1,3})\s*(?:h|hs|horas?)/g)) {
    const v = Number(m[1] ?? m[2]);
    if (v >= 0 && v <= 168) put({ slot: "hours_without_urine", value: v, confidence: 0.9, quote: quoteOf(t, m.index, m[0].length), source: "parent_text" });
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
    put({ slot: "temperature_c", value: v, confidence: 0.9, quote: quoteOf(t, start, m[0].length), source: "parent_text" });
  }

  for (const p of BOOL_PATTERNS) {
    if (out.has(p.slot)) continue;
    const neg = p.neg.map((r) => t.match(r)).find(Boolean);
    if (neg && neg.index !== undefined) {
      put({ slot: p.slot, value: false, confidence: 0.9, quote: quoteOf(t, neg.index, neg[0].length), source: "parent_text" });
      continue;
    }
    for (const r of p.pos) {
      const m = t.match(r);
      if (!m || m.index === undefined) continue;
      const negated = NEGATION_BEFORE.test(t.slice(Math.max(0, m.index - 20), m.index));
      put({ slot: p.slot, value: !negated, confidence: 0.9, quote: quoteOf(t, Math.max(0, m.index - (negated ? 8 : 0)), m[0].length + (negated ? 8 : 0)), source: "parent_text" });
      break;
    }
  }
  return [...out.values()];
}
