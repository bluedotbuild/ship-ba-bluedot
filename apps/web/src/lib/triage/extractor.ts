import { currentByok, llmModelFor, redactSecrets, safeErrorMessage } from "@/lib/triage/byok";
import { generateText, Output } from "ai";
import { z } from "zod";
import { FactSlotIdSchema, slotValueIssue, type FactSlotId, type SlotObservation } from "@upa/contracts";
import type { TurnInputRequest } from "./schemas";

/**
 * Extractor híbrido de hechos clínicos.
 * - widget / confirm / tap_counter: canal autoritativo y determinístico, nunca pasa por el LLM.
 * - text: parser clínico determinístico (español rioplatense pediátrico) SIEMPRE; el LLM (AI Gateway) solo suma
 *   hechos por el canal del modelo, que reduceTurn marca como no autoritativo y nunca puede apagar una alerta.
 * Si no hay credencial de AI Gateway, o el LLM falla / tarda, el resultado es el del parser: nunca se rompe el turno.
 */

export type ExtractorMode = "widget" | "deterministic" | "hybrid" | "deterministic_fallback";

export interface ModelFactDraft {
  readonly slot: FactSlotId;
  readonly value: number | boolean;
  readonly quote: string;
  readonly confidence: number;
}

export interface ModelExtractorContext {
  readonly ageMonths: number | null;
  readonly signal: AbortSignal;
}

/** Extracción asistida por LLM. Inyectable para tests; la default usa AI SDK + Vercel AI Gateway. */
export type ModelExtractor = (text: string, ctx: ModelExtractorContext) => Promise<readonly ModelFactDraft[]>;

export interface ExtractorOptions {
  /** null = solo determinístico. */
  readonly modelExtractor?: ModelExtractor | null;
  readonly modelTimeoutMs?: number;
}

export interface ExtractionContext {
  readonly turnId: string;
  readonly observedAt: string;
  readonly ageMonths: number | null;
}

export interface TapMeasurement {
  readonly tapsInWindow: number;
  readonly tapsIgnored: number;
  readonly windowSeconds: number;
  readonly rpm: number;
  readonly reportedRpm: number | null;
  readonly discrepancy: boolean;
}

export interface ExtractionResult {
  readonly mode: ExtractorMode;
  /** Canal confiable (parser, widget, medición). */
  readonly ruleFacts: readonly SlotObservation[];
  /** Canal del modelo (no autoritativo). */
  readonly modelFacts: readonly SlotObservation[];
  /** Hechos del LLM descartados: valor fuera de dominio o cita que no aparece en el texto del padre. */
  readonly rejectedModelFacts: number;
  readonly modelError: string | null;
  readonly tapMeasurement: TapMeasurement | null;
}

// ───────────────────────── parser determinístico ─────────────────────────

/** Minúsculas y sin tildes, preservando 1 carácter por carácter (los índices sirven para citar el texto original). */
function fold(text: string): string {
  let out = "";
  for (const ch of text) {
    const base = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    // Mismo largo UTF-16 que el original (emojis incluidos): los índices del texto plegado citan el texto real.
    out += base.length === ch.length ? base : " ".repeat(ch.length);
  }
  return out;
}

const CONF_EXPLICIT_NUMBER = 0.9;
const CONF_EXPLICIT_SIGN = 0.85;
/** Por debajo del umbral del motor (0,75): un dato crítico así queda pendiente de confirmación. */
const CONF_UNCERTAIN = 0.6;

interface BooleanLexeme {
  readonly slot: FactSlotId;
  readonly pattern: RegExp;
  /** Valor que afirma la frase (false = frase explícitamente tranquilizadora, ej. "llora con lágrimas"). */
  readonly value: boolean;
  readonly confidence?: number;
}

const B = (slot: FactSlotId, pattern: RegExp, value = true, confidence?: number): BooleanLexeme => ({ slot, pattern, value, confidence });

/** Léxico clínico (texto plegado: minúsculas, sin tildes). Orden irrelevante: cada match es independiente. */
const BOOLEAN_LEXICON: readonly BooleanLexeme[] = [
  B("intercostal_retractions", /\btiraje\b|se le hunde[n]? (?:las |la piel (?:de |entre )?(?:las )?)?costillas|costillas hundidas|se le marcan (?:mucho )?las costillas|se le hunde (?:el )?pecho/g),
  B("seizure", /\bconvuls\w*|se puso (?:todo |toda )?rigid[oa]|se sacudi\w*|sacudidas/g),
  B("nonblanching_rash", /\bpetequia\w*|\bpurpura\b|manch\w* que no se (?:borra\w*|va\w*|desaparece\w*)|puntitos (?:rojos )?que no se borra\w*/g),
  B("cyanosis", /\bcianos\w*|labios (?:azules|morados|violetas)|se puso (?:azul|morad[oa])|(?:lengua|piel) azul\w*/g),
  B("feeding_refusal_or_lethargy", /\bletarg\w*|cuesta (?:mucho )?despertarlo|no se despierta|muy dormid[oa]|rechaza (?:el |la )?(?:pecho|teta|mamadera|comida|alimento)|no quiere (?:comer|tomar (?:el )?pecho|la teta|la mamadera)/g),
  B("feeding_refusal_or_lethargy", /\b(?:muy )?decaid[oa]\b|\bcaidito\b|\bapagadit?[oa]\b|sin energia/g, true, CONF_UNCERTAIN),
  B("feeding_refusal_or_lethargy", /\bcome bien\b|toma bien (?:el )?(?:pecho|la teta|la mamadera)/g, false),
  B("grunting", /\bquejido\w*|se queja (?:cuando|al) respira\w*/g),
  B("nasal_flaring", /\baleteo nasal\b|\baletea\b|se le abren (?:mucho )?las (?:alas de la )?nari[zc]\w*/g),
  B("dry_mouth", /\bboca sec[ao]\b|lengua sec[ao]\b|labios secos/g),
  B("no_tears", /llora sin lagrimas|\bsin lagrimas\b|no le salen (?:las )?lagrimas|no tiene lagrimas/g),
  B("no_tears", /llora con lagrimas|le salen (?:las )?lagrimas/g, false),
  B("persistent_vomiting", /vomita todo|vomitos? (?:persistentes|a repeticion|todo el tiempo)|no para de vomitar|vomit\w* \d+ veces/g),
  B("fluid_refusal", /no quiere tomar (?:agua|liquido\w*|nada)|rechaza (?:el agua|los liquidos|todo)|no toma (?:nada|liquido\w*|agua)/g),
  B("fluid_refusal", /toma bien (?:el )?(?:agua|liquido\w*)/g, false),
  B("circulation_abnormal", /muy palid[oa]|marmolad[oa]|piel manchada|\bgrisace[oa]\b|\bcenicient[oa]\b/g),
  B("appearance_abnormal", /mirada perdida|no se consuela|no reacciona|poco reactiv[oa]|no responde/g),
];

const NEGATORS = new Set(["no", "sin", "nunca", "ni", "tampoco", "niega", "descarto", "descartamos"]);
const UNCERTAIN = /\b(?:no se si|no estoy segur[oa]|capaz que|puede ser que|creo que|me parece que)\b/;
/** La coma corta la cláusula: "no tiene fiebre, se le hunden las costillas" NO niega el tiraje. */
const CLAUSE_BREAK = /[.,;:!?\n]|\bpero\b|\by\b|\be\b/g;

/** Texto de la cláusula previa al match (hasta el último corte de oración o "pero"). */
function clauseBefore(folded: string, index: number): string {
  const before = folded.slice(Math.max(0, index - 80), index);
  let cut = 0;
  for (const m of before.matchAll(CLAUSE_BREAK)) cut = (m.index ?? 0) + m[0].length;
  return before.slice(cut);
}

function polarity(folded: string, index: number): { negated: boolean; uncertain: boolean; scopeStart: number } {
  const clause = clauseBefore(folded, index);
  const uncertain = UNCERTAIN.test(clause);
  const words = clause.trim().split(/[^a-z]+/).filter(Boolean).slice(-3);
  const negated = !uncertain && words.some((w) => NEGATORS.has(w));
  // La cita incluye la negación / duda: el pediatra ve de dónde salió la polaridad.
  const scopeStart = negated || uncertain ? index - clause.trimStart().length : index;
  return { negated, uncertain, scopeStart };
}

interface Draft {
  readonly slot: FactSlotId;
  readonly value: number | boolean;
  readonly confidence: number;
  readonly start: number;
  readonly end: number;
}

/** Horas sin orinar: solo con relación temporal explícita con la ausencia de pis (nunca por proximidad). */
const URINE_VERB = "(?:hace pis|hizo pis|orina\\w*|orino|moja\\w* (?:el )?panal|mojo (?:el )?panal)";
const HOURS = "(\\d{1,3})\\s*(?:horas|hs|h)\\b";
const HOURS_WITHOUT_URINE: readonly RegExp[] = [
  new RegExp(HOURS + "\\s*sin\\s*(?:hacer\\s*)?(?:pis|orinar|mojar (?:el )?panal)", "g"),
  new RegExp("hace\\s*" + HOURS + "\\s*(?:que\\s*)?no\\s*" + URINE_VERB, "g"),
  new RegExp("(?:ultima vez que " + URINE_VERB + "|ultimo panal mojado)[^.;!?\\n]{0,20}?hace\\s*" + HOURS, "g"),
  new RegExp("no\\s*" + URINE_VERB + "\\s*(?:desde\\s*)?(?:hace\\s*)?" + HOURS, "g"),
  new RegExp("(?:panal|panales) sec[oa]s?\\s*(?:desde\\s*)?(?:hace\\s*)?" + HOURS, "g"),
];

function hoursDrafts(folded: string): Draft[] {
  const out: Draft[] = [];
  for (const re of HOURS_WITHOUT_URINE) {
    for (const m of folded.matchAll(re)) {
      const value = Number(m[1]);
      if (slotValueIssue("hours_without_urine", value) !== null) continue;
      const start = m.index ?? 0;
      out.push({ slot: "hours_without_urine", value, confidence: CONF_EXPLICIT_NUMBER, start, end: start + m[0].length });
    }
  }
  return out;
}
const RR_AFTER = /^\s*(?:respiraciones|respiros|resp\b|rpm\b)(?:\s*(?:por|x|al|en un|\/)\s*(?:minuto|min)\b)?/;
/** "veces" solo es FR pegado a "respira" o con unidad de tiempo explícita ("vomitó 3 veces" no es FR). */
const VECES_PER_TIME = /^\s*veces\s*(?:(?:por|x|al|en un|\/)\s*(?:minuto|min)\b|en\s*\d{1,2}\s*(?:segundos|seg\b|s\b))/;
const VECES_AFTER = /^\s*veces(?:\s*(?:por|x|al|en un|\/)\s*(?:minuto|min)\b)?/;
const RR_BEFORE = /(?:respira|frecuencia respiratoria|\bfr)\s*(?:de|a|en|:)?\s*$/;
const TEMP_UNIT_AFTER = /^\s*(?:°|º|grados|c\b)/;
const TEMP_BEFORE = /(?:fiebre|temperatura|termometro|marco|marca|febril|\btiene|\btuvo|volo|levanto)\s*(?:de|en|:)?\s*$/;
const NOT_TEMP_AFTER = /^\s*(?:respir|resp\b|rpm|veces|hora|hs\b|h\b|mes|dia|kg|kilo|minut|segund|años|anos)/;
const WINDOW_SECONDS = /^\s*(?:respiraciones|respiros|veces)?\s*en\s*(\d{1,2})\s*(?:segundos|seg\b|s\b)/;

function parseNumber(raw: string): number {
  return Number(raw.replace(",", "."));
}

function numericDrafts(folded: string): Draft[] {
  const out: Draft[] = [];
  for (const m of folded.matchAll(/\d{1,3}(?:[.,]\d{1,2})?/g)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const value = parseNumber(m[0]);
    const after = folded.slice(end, end + 40);
    const before = folded.slice(Math.max(0, start - 30), start);

    const win = WINDOW_SECONDS.exec(after);
    const rrTail = RR_AFTER.exec(after) ?? (RR_BEFORE.test(before) ? VECES_AFTER.exec(after) : VECES_PER_TIME.exec(after));
    if ((rrTail || RR_BEFORE.test(before)) && Number.isInteger(value)) {
      const seconds = win ? Number(win[1]) : 60;
      if (seconds >= 10 && seconds <= 60) {
        const rpm = Math.round((value * 60) / seconds);
        if (slotValueIssue("respiratory_rate", rpm) === null) {
          const tail = win ? win[0].length : (rrTail?.[0].length ?? 0);
          out.push({ slot: "respiratory_rate", value: rpm, confidence: CONF_EXPLICIT_NUMBER, start, end: end + tail });
        }
      }
      continue;
    }
    const hasDecimal = /[.,]/.test(m[0]);
    if (
      value >= 34 && value <= 43.9 && !NOT_TEMP_AFTER.test(after) &&
      (hasDecimal || TEMP_UNIT_AFTER.test(after) || TEMP_BEFORE.test(before)) &&
      slotValueIssue("temperature_c", value) === null
    ) {
      out.push({ slot: "temperature_c", value, confidence: CONF_EXPLICIT_NUMBER, start, end: end + (TEMP_UNIT_AFTER.exec(after)?.[0].length ?? 0) });
    }
  }
  return out;
}

function booleanDrafts(folded: string): Draft[] {
  const out: Draft[] = [];
  for (const lex of BOOLEAN_LEXICON) {
    for (const m of folded.matchAll(lex.pattern)) {
      const start = m.index ?? 0;
      const { negated, uncertain, scopeStart } = polarity(folded, start);
      // Negar una frase tranquilizadora ("no come bien") es ambiguo: no se infiere nada.
      if (negated && !lex.value) continue;
      const value = negated ? !lex.value : lex.value;
      const confidence = uncertain ? CONF_UNCERTAIN : (lex.confidence ?? CONF_EXPLICIT_SIGN);
      out.push({ slot: lex.slot, value, confidence, start: scopeStart, end: start + m[0].length });
    }
  }
  return out;
}

/**
 * Parser clínico determinístico: misma entrada → mismos hechos, mismo orden, mismos ids.
 * Por slot conserva una observación por valor distinto (si el padre se contradice, el motor ve el conflicto y pide
 * confirmación: nunca se elige un valor por orden de aparición).
 */
export function extractDeterministicFacts(text: string, ctx: ExtractionContext): SlotObservation[] {
  const nfc = text.normalize("NFC");
  const folded = fold(nfc);
  const drafts = [...numericDrafts(folded), ...hoursDrafts(folded), ...booleanDrafts(folded)].sort((a, b) => a.start - b.start || (a.slot < b.slot ? -1 : 1));
  const kept = new Map<string, Draft>();
  for (const d of drafts) {
    const key = d.slot + "=" + String(d.value);
    const prev = kept.get(key);
    // Mismo slot y valor: se queda la mención más segura (o la primera).
    if (!prev || d.confidence > prev.confidence) kept.set(key, d);
  }
  return [...kept.values()]
    .sort((a, b) => a.start - b.start || (a.slot < b.slot ? -1 : 1))
    .map((d, i) => ({
      id: ctx.turnId + ":text:" + i + ":" + d.slot,
      slot: d.slot,
      value: d.value,
      confidence: d.confidence,
      quote: nfc.slice(d.start, d.end).trim() || null,
      source: "parent_text" as const,
      extractedBy: "deterministic" as const,
      observedAt: ctx.observedAt,
      turnId: ctx.turnId,
      accepted: false,
    }));
}

// ───────────────────────── canal estructurado (widgets) ─────────────────────────

/** Frecuencia respiratoria recalculada en el servidor: taps dentro de la ventana × 60 / ventana. */
export function measureRespiratoryRate(tapTimestampsMs: readonly number[], windowSeconds: number, reportedRpm?: number): TapMeasurement {
  const windowMs = windowSeconds * 1000;
  const inWindow = tapTimestampsMs.filter((t) => Number.isFinite(t) && t >= 0 && t <= windowMs).length;
  const rpm = Math.round((inWindow * 60) / windowSeconds);
  return {
    tapsInWindow: inWindow,
    tapsIgnored: tapTimestampsMs.length - inWindow,
    windowSeconds,
    rpm,
    reportedRpm: reportedRpm ?? null,
    discrepancy: reportedRpm !== undefined && Math.abs(reportedRpm - rpm) > 2,
  };
}

/** Menos de 3 respiraciones contadas en la ventana: medición dudosa → confirmación antes de aceptar. */
const MIN_RELIABLE_TAPS = 3;

function structuredFacts(input: Exclude<TurnInputRequest, { kind: "text" } | { kind: "unsure" }>, ctx: ExtractionContext): { facts: SlotObservation[]; tap: TapMeasurement | null } {
  const stamp = { observedAt: ctx.observedAt, turnId: ctx.turnId, accepted: false, extractedBy: "deterministic" as const, source: "measured_widget" as const };
  if (input.kind === "tap_counter") {
    const tap = measureRespiratoryRate(input.tapTimestampsMs, input.windowSeconds, input.reportedRpm);
    const issue = slotValueIssue("respiratory_rate", tap.rpm);
    if (issue) return { facts: [], tap };
    return {
      tap,
      facts: [{
        ...stamp,
        id: ctx.turnId + ":tap:respiratory_rate",
        slot: "respiratory_rate",
        value: tap.rpm,
        // Medición guiada = 0,95 fijo (contrato); con muy pocos taps, por debajo del umbral.
        confidence: tap.tapsInWindow < MIN_RELIABLE_TAPS ? 0.5 : 0.95,
        quote: "medido: " + tap.tapsInWindow + " taps en " + tap.windowSeconds + " s → " + tap.rpm + " rpm" +
          (tap.discrepancy ? " (el dispositivo informó " + tap.reportedRpm + " rpm; se usa el recálculo del servidor)" : ""),
      }],
    };
  }
  return {
    tap: null,
    facts: [{
      ...stamp,
      id: ctx.turnId + ":" + input.kind + ":" + input.slot,
      slot: input.slot,
      value: input.value,
      confidence: 1,
      quote: (input.kind === "confirm" ? "confirmado por el padre: " : "respuesta del widget: ") + String(input.value),
    }],
  };
}

// ───────────────────────── canal del modelo (LLM) ─────────────────────────

const ModelFactsSchema = z.object({
  facts: z
    .array(
      z.object({
        slot: FactSlotIdSchema,
        value: z.union([z.number(), z.boolean()]),
        quote: z.string().max(300).describe("Fragmento LITERAL del mensaje del padre que respalda el dato"),
        confidence: z.number().min(0).max(1),
      }),
    )
    .max(24),
});

const MODEL_SYSTEM = [
  "Sos un extractor clínico pediátrico. Leés el mensaje de un padre o madre (español rioplatense) y devolvés SOLO hechos",
  "explícitos para estos slots: " + FactSlotIdSchema.options.join(", ") + ".",
  "Reglas: no inventes ni infieras datos que el texto no dice; temperatura en °C; respiratory_rate en respiraciones por minuto;",
  "hours_without_urine en horas; los booleanos son true si el signo está presente y false si el padre lo niega explícitamente.",
  "quote debe ser un fragmento literal del mensaje. No diagnostiques ni des indicaciones.",
].join(" ");

export const DEFAULT_TRIAGE_MODEL = "anthropic/claude-opus-5.5";

/**
 * Hay credencial de AI Gateway: AI_GATEWAY_API_KEY, o el token OIDC de Vercel. En un deployment el token llega por
 * request (header x-vercel-oidc-token), no en process.env, así que alcanza con VERCEL=1; en local, `vercel env pull`.
 */
export function hasGatewayAuth(env: Record<string, string | undefined> = process.env): boolean {
  // Demo archivada (Ship BA 2026): LLM apagado por defecto para no gastar créditos del AI Gateway.
  // Solo se reactiva con LLM_DISABLED=0 explícito. Aunque no haya AI_GATEWAY_API_KEY, en Vercel el Gateway
  // autentica por OIDC, así que sacar la clave no alcanza: este corte va primero.
  if (env.LLM_DISABLED?.trim() !== "0") return false;
  return Boolean(env.AI_GATEWAY_API_KEY?.trim() || env.VERCEL_OIDC_TOKEN?.trim() || env.VERCEL === "1");
}

/** Extractor por AI SDK + AI Gateway (modelo por TRIAGE_EXTRACTOR_MODEL). */
export function gatewayModelExtractor(modelId = process.env.TRIAGE_EXTRACTOR_MODEL || DEFAULT_TRIAGE_MODEL): ModelExtractor {
  return async (text, ctx) => {
    const result = await generateText({
      model: llmModelFor(modelId),
      system: MODEL_SYSTEM,
      prompt: "Edad del paciente: " + (ctx.ageMonths ?? "desconocida") + " meses.\nMensaje del padre:\n<<<" + text + ">>>",
      output: Output.object({ schema: ModelFactsSchema }),
      maxRetries: 0,
      abortSignal: ctx.signal,
    });
    return result.output.facts;
  };
}

/** Modelo activo solo si hay credencial de AI Gateway; si no, null (100 % determinístico). */
export function modelExtractorFromEnv(env: Record<string, string | undefined> = process.env): ModelExtractor | null {
  return hasGatewayAuth(env) ? gatewayModelExtractor(env.TRIAGE_EXTRACTOR_MODEL || DEFAULT_TRIAGE_MODEL) : null;
}

/**
 * Extractor por pedido: si el visitante mandó su key (BYOK), usa esa key aunque el LLM del proyecto esté apagado.
 * Si no, lo que diga el entorno (en la demo archivada, null).
 */
export function modelExtractorForRequest(env: Record<string, string | undefined> = process.env): ModelExtractor | null {
  return currentByok() ? gatewayModelExtractor(env.TRIAGE_EXTRACTOR_MODEL || DEFAULT_TRIAGE_MODEL) : modelExtractorFromEnv(env);
}

const DEFAULT_MODEL_TIMEOUT_MS = 6000;
/**
 * Un dato del modelo nunca se acepta solo: su confianza queda por debajo del umbral del motor (0,75), así todo slot
 * crítico que complete el LLM pasa por confirmación del padre (SAFETY_GATE) antes de contar como evidencia.
 */
export const MODEL_CONFIDENCE_CAP = 0.7;
/** La edad sale solo del perfil base (birthDate): ni el LLM ni un widget la pisan. */
const BASE_ONLY_SLOTS = new Set<FactSlotId>(["age_months"]);

async function runModel(extractor: ModelExtractor, text: string, ctx: ExtractionContext, timeoutMs: number) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("timeout del modelo (" + timeoutMs + " ms)"));
    }, timeoutMs);
  });
  try {
    return await Promise.race([extractor(text, { ageMonths: ctx.ageMonths, signal: controller.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function modelObservations(drafts: readonly ModelFactDraft[], text: string, ctx: ExtractionContext, ruleSlots: ReadonlySet<FactSlotId>): { facts: SlotObservation[]; rejected: number } {
  const folded = fold(text.normalize("NFC"));
  const facts: SlotObservation[] = [];
  const seen = new Set<string>();
  let rejected = 0;
  drafts.forEach((d, i) => {
    const parsedSlot = FactSlotIdSchema.safeParse(d.slot);
    const quote = typeof d.quote === "string" ? d.quote.trim() : "";
    const key = String(d.slot) + "=" + String(d.value);
    // Anti-alucinación: la cita tiene que existir en el texto del padre; valor dentro del dominio fisiológico.
    // Las reglas mandan: el modelo solo completa slots que el parser no extrajo en este turno (nunca contradice ni
    // "confirma" una alarma determinística, así activar el LLM jamás baja un escalamiento a confirming).
    if (
      !parsedSlot.success || BASE_ONLY_SLOTS.has(parsedSlot.data) || ruleSlots.has(parsedSlot.data) ||
      slotValueIssue(parsedSlot.data, d.value) !== null || !quote || !folded.includes(fold(quote.normalize("NFC"))) || seen.has(key)
    ) {
      rejected++;
      return;
    }
    seen.add(key);
    const confidence = Number.isFinite(d.confidence) ? Math.min(Math.max(d.confidence, 0), MODEL_CONFIDENCE_CAP) : 0.5;
    facts.push({
      id: ctx.turnId + ":model:" + i + ":" + parsedSlot.data,
      slot: parsedSlot.data,
      value: d.value,
      confidence,
      quote,
      source: "parent_text",
      extractedBy: "frontier",
      observedAt: ctx.observedAt,
      turnId: ctx.turnId,
      accepted: false,
    });
  });
  return { facts, rejected };
}

/** Punto de entrada: una entrada del padre → hechos sellados para reduceTurn. */
export async function extractFacts(input: TurnInputRequest, ctx: ExtractionContext, options: ExtractorOptions = {}): Promise<ExtractionResult> {
  if (input.kind === "unsure") {
    // "No sé": no hay evidencia; el slot sigue abierto y el turno consume presupuesto (al agotarse → revisión manual).
    return { mode: "widget", ruleFacts: [], modelFacts: [], rejectedModelFacts: 0, modelError: null, tapMeasurement: null };
  }
  if (input.kind !== "text") {
    const { facts, tap } = structuredFacts(input, ctx);
    return { mode: "widget", ruleFacts: facts, modelFacts: [], rejectedModelFacts: 0, modelError: null, tapMeasurement: tap };
  }
  const ruleFacts = extractDeterministicFacts(input.text, ctx);
  const extractor = options.modelExtractor ?? null;
  if (!extractor) return { mode: "deterministic", ruleFacts, modelFacts: [], rejectedModelFacts: 0, modelError: null, tapMeasurement: null };
  try {
    const drafts = await runModel(extractor, input.text, ctx, options.modelTimeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS);
    const ruleSlots = new Set(ruleFacts.map((f) => f.slot));
    const { facts, rejected } = modelObservations(Array.isArray(drafts) ? drafts : [], input.text, ctx, ruleSlots);
    return { mode: "hybrid", ruleFacts, modelFacts: facts, rejectedModelFacts: rejected, modelError: null, tapMeasurement: null };
  } catch (e) {
    return {
      mode: "deterministic_fallback",
      ruleFacts,
      modelFacts: [],
      rejectedModelFacts: 0,
      modelError: e instanceof Error ? redactSecrets(e.message).slice(0, 200) : "error del modelo",
      tapMeasurement: null,
    };
  }
}
