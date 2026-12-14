import { currentByok, llmModelFor, redactSecrets, safeErrorMessage } from "@/lib/triage/byok";
import { generateText, Output } from "ai";
import { z } from "zod";
import { FactSlotIdSchema, type FactSlotId, type PatientBase } from "@upa/contracts";
import {
  DOSING_CATALOG_VERSION,
  calculatePediatricDose,
  computeDecisionHash,
  canonicalJson,
  sha256Hex,
  type DecisionPayloadV2,
  type DoseResult,
  type DrugId,
  jevDecide,
  jevQuestion,
  type JevBankAnswer,
  type JevDecision,
} from "@upa/triage-core";
import { DEFAULT_TRIAGE_MODEL, hasGatewayAuth } from "./extractor";

/**
 * Propuesta de diagnóstico para el pediatra. Solo se genera sobre una cadena de auditoría verificada con
 * canProceedToDiagnosis === true (lo garantiza el orquestador). El LLM, si está, redacta diferenciales y elige
 * entre planes de un catálogo cerrado; las dosis salen SIEMPRE de calculatePediatricDose (@upa/triage-core).
 */
export const PROPOSAL_VERSION = 1 as const;

export const DIAGNOSIS_DISCLAIMER =
  "Borrador generado por software para revisión del pediatra: no es un diagnóstico ni una indicación médica. " +
  "Las dosis son cálculos determinísticos por peso pendientes de validación clínica. No reemplaza la consulta con un profesional.";

export type ProposalMode = "llm" | "deterministic_demo";

export interface ProposedDifferential {
  readonly id: string;
  readonly label: string;
  readonly rank: number;
  /** Ranking estimado, NO calibrado: siempre null en esta versión. */
  readonly probability: null;
  /** Plausibilidad cualitativa que asignó el LLM (alta/media/baja). null en modo determinístico: nunca se inventa. */
  readonly level: DifferentialLevel | null;
  readonly reasoning: string;
  readonly supportingSlots: readonly FactSlotId[];
  readonly againstSlots: readonly FactSlotId[];
  readonly mustNotMiss: boolean;
}

export type DifferentialLevel = "alta" | "media" | "baja";

/** Plan específico por diagnóstico: elige un tratamiento del catálogo cerrado + estudios y seguimiento (lo escribe el código). */
export interface DiagnosisPlan {
  readonly diagnosisId: string;
  readonly treatmentId: string;
  readonly specificCare: readonly string[];
  readonly studies: readonly string[];
  readonly followUp: string;
}

export interface ProposedTreatment {
  readonly id: string;
  readonly label: string;
  readonly drugs: readonly DrugId[];
  readonly homeCare: readonly string[];
  readonly returnPrecautions: readonly string[];
}

export interface DosingEntry {
  readonly drug: DrugId;
  /** No sabemos qué recibió en las últimas 24 h: el cálculo asume 0 y Pablo lo tiene que confirmar. */
  readonly assumesNoPriorDoses: true;
  readonly result: DoseResult;
}

export interface DiagnosisProposal {
  readonly proposalVersion: typeof PROPOSAL_VERSION;
  readonly caseId: string;
  readonly revision: number;
  /** traceHash del último turno: la propuesta queda atada a esta cadena exacta. */
  readonly headHash: string;
  readonly decisionHash: string;
  readonly protocolSha256: string;
  readonly mode: ProposalMode;
  readonly model: string | null;
  readonly differentials: readonly ProposedDifferential[];
  readonly treatments: readonly ProposedTreatment[];
  /** Un plan por diferencial: al elegir el diagnóstico, la UI salta al tratamiento que le corresponde. */
  readonly plans: readonly DiagnosisPlan[];
  readonly dosing: readonly DosingEntry[];
  /** «No hay que perderlo» que quedó fuera del top 3: se muestra aparte como «A descartar», no es seleccionable. */
  readonly ruleOut: readonly RuleOutEntry[];
  /** Evidencia de la política Jev (banco de preguntas + posterior bayesiana) con la que se ordenó la propuesta. */
  readonly jev: ProposalJevEvidence;
  readonly dosingCatalogVersion: string;
  readonly dataGaps: readonly string[];
  /** Citas del LLM a slots sin evidencia, descartadas. */
  readonly rejectedCitations: number;
  readonly draftPendingClinicalReview: true;
  readonly disclaimer: string;
}

export interface RuleOutEntry {
  readonly id: string;
  readonly label: string;
  readonly reasoning: string;
}

export interface ProposalJevEvidence {
  readonly policyVersion: string;
  readonly tableHash: string;
  readonly jevHash: string;
  readonly stopReason: JevDecision["stopReason"];
  readonly bankAnswers: readonly JevBankAnswer[];
  readonly posterior: readonly { readonly id: string; readonly probability: number }[];
}

/** Cuántos diagnósticos se le ofrecen a Pablo para elegir. */
export const TOP_DIFFERENTIALS = 3;

export interface DiagnosisContext {
  readonly caseId: string;
  readonly revision: number;
  readonly headHash: string;
  readonly decision: DecisionPayloadV2;
  readonly base: PatientBase;
  /** Respuestas del banco de Jev (relato + preguntas). Sin esto, la posterior sale solo de priors + hechos. */
  readonly bankAnswers?: readonly JevBankAnswer[];
}

/** Jev en el cierre: mismo cálculo puro que en el browser, sobre los hechos verificados del motor. */
export function jevForDecision(decision: DecisionPayloadV2, ageMonths: number, bankAnswers: readonly JevBankAnswer[] = []): JevDecision {
  return jevDecide({
    ageMonths,
    status: decision.status,
    triggeredRuleIds: decision.triggeredRuleIds,
    canProceedToDiagnosis: decision.canProceedToDiagnosis,
    needsManualReview: decision.needsManualReview,
    safetySlots: [],
    missingRequired: [],
    facts: decision.normalizedFacts,
    bankAnswers,
  });
}

// ───────────────────────── catálogo cerrado de planes ─────────────────────────

const RETURN_PRECAUTIONS = [
  "Si se le hunden las costillas al respirar o respira muy rápido",
  "Si rechaza el pecho, la mamadera o los líquidos, o está muy dormido",
  "Si se pone azul o pálido, o tiene manchitas que no se borran",
  "Si la fiebre dura más de 48 h",
];

const TREATMENTS: Readonly<Record<string, ProposedTreatment>> = {
  "tx-sosten": {
    id: "tx-sosten",
    label: "Medidas de sostén en casa, sin medicación",
    drugs: [],
    homeCare: ["Lavados nasales con solución fisiológica antes de comer", "Tomas más chicas y frecuentes", "Control de temperatura cada 6 h"],
    returnPrecautions: RETURN_PRECAUTIONS,
  },
  "tx-paracetamol": {
    id: "tx-paracetamol",
    label: "Antitérmico: paracetamol por peso + medidas de sostén",
    drugs: ["paracetamol"],
    homeCare: ["Lavados nasales con solución fisiológica antes de comer", "Tomas más chicas y frecuentes"],
    returnPrecautions: RETURN_PRECAUTIONS,
  },
  "tx-ibuprofeno": {
    id: "tx-ibuprofeno",
    label: "Antitérmico: ibuprofeno por peso + medidas de sostén",
    drugs: ["ibuprofen"],
    homeCare: ["Lavados nasales con solución fisiológica antes de comer", "Dar con comida", "Tomas más chicas y frecuentes"],
    returnPrecautions: RETURN_PRECAUTIONS,
  },
};

type Facts = ReadonlyMap<FactSlotId, number | boolean>;

function factsOf(decision: DecisionPayloadV2): Facts {
  return new Map(decision.normalizedFacts.map((f) => [f.slot, f.value]));
}

/** Planes aplicables: solo los antitérmicos que el calculador de dosis habilita para este paciente. */
function applicableTreatments(facts: Facts, dosing: readonly DosingEntry[]): ProposedTreatment[] {
  const febrile = typeof facts.get("temperature_c") === "number" && (facts.get("temperature_c") as number) >= 38;
  const ok = new Set(dosing.filter((d) => d.result.ok).map((d) => d.drug));
  const out = [TREATMENTS["tx-sosten"]!];
  if (febrile && ok.has("paracetamol")) out.push(TREATMENTS["tx-paracetamol"]!);
  if (febrile && ok.has("ibuprofen")) out.push(TREATMENTS["tx-ibuprofeno"]!);
  out.push({
    id: "tx-control-presencial",
    label: "Evaluación presencial con pediatra en menos de 24 h" + (febrile && ok.has("paracetamol") ? " + paracetamol por peso" : ""),
    drugs: febrile && ok.has("paracetamol") ? ["paracetamol"] : [],
    homeCare: ["No dar antibióticos sin indicación médica", "Ofrecer líquidos seguido", "Anotar la temperatura y la medicación que recibe"],
    returnPrecautions: RETURN_PRECAUTIONS,
  });
  return out;
}

const PLAN_TEXT: Readonly<Record<DifferentialId, { readonly care: readonly string[]; readonly studies: readonly string[]; readonly followUp: string; readonly presencial: boolean }>> = {
  "dx-bronquiolitis-leve": {
    care: ["Lavados nasales antes de cada toma", "Dormir boca arriba, en superficie firme y sin almohadas (sueño seguro)", "Tomas fraccionadas"],
    studies: ["Saturometría y auscultación en el control"],
    followUp: "Control en 24–48 h: la bronquiolitis suele empeorar entre el día 3 y el 5.",
    presencial: false,
  },
  "dx-ivas": {
    care: ["Lavados nasales", "Hidratación frecuente", "Reposo relativo"],
    studies: [],
    followUp: "Control si la fiebre dura más de 48 h o aparece dificultad para respirar.",
    presencial: false,
  },
  "dx-neumonia": {
    care: ["No automedicar con antibióticos", "Hidratación frecuente"],
    studies: ["Auscultación pulmonar y saturación de oxígeno", "Radiografía de tórax si el pediatra la indica"],
    followUp: "Evaluación presencial hoy mismo para auscultar y medir la saturación.",
    presencial: true,
  },
  "dx-itu": {
    care: ["Ofrecer líquidos seguido", "No dar antibióticos antes de tomar la muestra de orina"],
    studies: ["Orina completa y urocultivo (muestra estéril)"],
    followUp: "Evaluación presencial en menos de 24 h para tomar la muestra de orina.",
    presencial: true,
  },
  "dx-otitis-media": {
    care: ["Consultar antes si el dolor es intenso o supura el oído", "Evitar que entre agua al oído"],
    studies: ["Otoscopia en el control"],
    followUp: "Control en 48–72 h; antes si supura el oído o sigue con fiebre.",
    presencial: false,
  },
  "dx-sindrome-febril-sin-foco": {
    care: ["Control de temperatura cada 6 h", "Ropa liviana e hidratación"],
    studies: ["Orina completa si la fiebre sigue más de 48 h sin foco"],
    followUp: "Control en 24–48 h o antes si aparece un signo de alarma.",
    presencial: false,
  },
};

/** Plan por diferencial, siempre dentro del catálogo cerrado de tratamientos aplicables a este paciente. */
export function plansFor(differentials: readonly ProposedDifferential[], treatments: readonly ProposedTreatment[], ageMonths: number): DiagnosisPlan[] {
  const has = (id: string) => treatments.some((t) => t.id === id);
  const antipyretic = (prefer: readonly string[]) => prefer.find(has) ?? "tx-sosten";
  return differentials.map((d) => {
    const text = PLAN_TEXT[d.id as DifferentialId];
    const presencial = text?.presencial || (d.id === "dx-sindrome-febril-sin-foco" && ageMonths < 3);
    const treatmentId = presencial
      ? "tx-control-presencial"
      : d.id === "dx-otitis-media"
        ? antipyretic(["tx-ibuprofeno", "tx-paracetamol"])
        : antipyretic(["tx-paracetamol", "tx-ibuprofeno"]);
    return { diagnosisId: d.id, treatmentId, specificCare: text?.care ?? [], studies: text?.studies ?? [], followUp: text?.followUp ?? "Control con el pediatra." };
  });
}

function computeDosing(base: PatientBase): DosingEntry[] {
  const drugs: DrugId[] = ["paracetamol", "ibuprofen"];
  return drugs.map((drug) => ({
    drug,
    assumesNoPriorDoses: true as const,
    result: calculatePediatricDose({ drug, weightKg: base.weightKg, ageMonths: base.ageMonths, allergies: base.allergies, mgGivenLast24h: 0, dosesGivenLast24h: 0 }),
  }));
}

const DATA_GAPS = ["Saturación de oxígeno", "Auscultación pulmonar", "Dosis de antitérmicos recibidas en las últimas 24 h"];

/**
 * Catálogo CERRADO de diferenciales (borrador pendiente de revisión de Pablo). Tanto el modo demo como el LLM solo
 * eligen y ordenan ids de acá: etiqueta, razonamiento y mustNotMiss los escribe el código, nunca el modelo. Así no hay
 * texto libre del LLM en la propuesta (ni medicación, ni dosis, ni nada fuera de contrato).
 */
export const DIFFERENTIAL_IDS = ["dx-bronquiolitis-leve", "dx-ivas", "dx-neumonia", "dx-itu", "dx-otitis-media", "dx-sindrome-febril-sin-foco"] as const;
export type DifferentialId = (typeof DIFFERENTIAL_IDS)[number];

/** Candidatos aplicables a este paciente, con razonamiento armado desde los hechos normalizados del motor. */
export function candidateDifferentials(facts: Facts, ageMonths: number): Map<DifferentialId, Omit<ProposedDifferential, "rank">> {
  const temp = facts.get("temperature_c");
  const febrile = typeof temp === "number" && temp >= 38;
  const tempTxt = typeof temp === "number" ? String(temp).replace(".", ",") + " °C" : "temperatura sin dato";
  const rr = facts.get("respiratory_rate");
  const rrTxt = typeof rr === "number" ? rr + " rpm" : "FR sin dato";
  const noRetractions = facts.get("intercostal_retractions") === false;
  const present = (slots: FactSlotId[]) => slots.filter((s) => facts.has(s));
  const out = new Map<DifferentialId, Omit<ProposedDifferential, "rank">>();
  const add = (id: DifferentialId, d: Omit<ProposedDifferential, "rank" | "id" | "probability" | "level">) => out.set(id, { id, probability: null, level: null, ...d });
  if (ageMonths < 24) {
    add("dx-bronquiolitis-leve", {
      label: "Bronquiolitis leve / infección respiratoria baja viral leve",
      reasoning: "Lactante de " + ageMonths + " meses con " + tempTxt + " y " + rrTxt + (noRetractions ? ", sin tiraje" : "") + ": cuadro respiratorio sin signos de gravedad del protocolo.",
      supportingSlots: present(["temperature_c", "respiratory_rate", "intercostal_retractions"]),
      againstSlots: [],
      mustNotMiss: false,
    });
  }
  add("dx-ivas", {
    label: "Infección respiratoria alta viral",
    reasoning: (febrile ? "Fiebre (" + tempTxt + ") " : "Cuadro ") + "con frecuencia respiratoria por debajo del umbral de taquipnea para la edad.",
    supportingSlots: present(["temperature_c", "respiratory_rate"]),
    againstSlots: [],
    mustNotMiss: false,
  });
  add("dx-neumonia", {
    label: "Neumonía",
    reasoning: "No se puede descartar sin examen físico ni saturación; no hay taquipnea ni tiraje según el protocolo.",
    supportingSlots: febrile ? ["temperature_c"] : [],
    againstSlots: present(["respiratory_rate", "intercostal_retractions"]),
    mustNotMiss: true,
  });
  if (febrile && ageMonths < 24) {
    add("dx-itu", {
      label: "Infección urinaria (fiebre sin foco claro en el lactante)",
      reasoning: "En menores de 2 años con fiebre, la infección urinaria es un diagnóstico que no hay que perder si el foco respiratorio no la explica.",
      supportingSlots: ["temperature_c"],
      againstSlots: [],
      mustNotMiss: true,
    });
  }
  if (febrile) {
    add("dx-otitis-media", {
      label: "Otitis media aguda",
      reasoning: "Complicación frecuente de los cuadros respiratorios virales con fiebre; requiere otoscopia.",
      supportingSlots: ["temperature_c"],
      againstSlots: [],
      mustNotMiss: false,
    });
    add("dx-sindrome-febril-sin-foco", {
      label: "Síndrome febril sin foco",
      reasoning: "Fiebre (" + tempTxt + ") sin un foco confirmado por examen físico.",
      supportingSlots: ["temperature_c"],
      againstSlots: [],
      mustNotMiss: ageMonths < 3,
    });
  }
  return out;
}

const ranked = (list: Omit<ProposedDifferential, "rank">[]): ProposedDifferential[] => list.map((d, i) => ({ ...d, rank: i + 1 }));

/** Orden por posterior de Jev (desempate estable por el orden del catálogo). */
function posteriorOrder(posterior: ReadonlyMap<string, number>): DifferentialId[] {
  return [...DIFFERENTIAL_IDS].sort((a, b) => (posterior.get(b) ?? 0) - (posterior.get(a) ?? 0) || DIFFERENTIAL_IDS.indexOf(a) - DIFFERENTIAL_IDS.indexOf(b));
}

/** Generador clínico estructurado de DEMO (sin LLM): candidatos del catálogo ordenados por la posterior de Jev. */
export function deterministicDifferentials(facts: Facts, ageMonths: number, posterior: ReadonlyMap<string, number> = new Map()): ProposedDifferential[] {
  const candidates = candidateDifferentials(facts, ageMonths);
  return ranked(posteriorOrder(posterior).flatMap((id) => (candidates.has(id) ? [candidates.get(id)!] : [])));
}

/** Top 3 para Pablo + los «no hay que perderlo» que quedaron afuera (a descartar, no seleccionables). */
export function topWithRuleOut(full: readonly Omit<ProposedDifferential, "rank">[]): { differentials: ProposedDifferential[]; ruleOut: RuleOutEntry[] } {
  const top = full.slice(0, TOP_DIFFERENTIALS);
  const ruleOut = full.slice(TOP_DIFFERENTIALS).filter((d) => d.mustNotMiss).map((d) => ({ id: d.id, label: d.label, reasoning: d.reasoning }));
  return { differentials: ranked(top), ruleOut };
}

// ───────────────────────── modo LLM (opcional) ─────────────────────────

export interface DiagnosisModelInput {
  readonly ageMonths: number;
  readonly weightKg: number;
  readonly facts: readonly { readonly slot: FactSlotId; readonly value: number | boolean }[];
  /** Ids del catálogo cerrado aplicables a este paciente: el modelo solo elige y ordena entre estos. */
  readonly candidates: readonly { readonly id: DifferentialId; readonly label: string }[];
  /** Posterior de Jev sobre los candidatos (borrador pendiente de validación clínica) y respuestas del banco. */
  readonly posterior?: readonly { readonly id: string; readonly probability: number }[];
  readonly bankAnswers?: readonly { readonly question: string; readonly answer: string }[];
  readonly signal: AbortSignal;
}

export interface DiagnosisModelOutput {
  readonly rankedDifferentialIds: readonly string[];
  /** Plausibilidad cualitativa por id (opcional; ids fuera de los elegidos se ignoran). */
  readonly likelihoods?: readonly { readonly id: string; readonly level: DifferentialLevel }[];
}

export interface DiagnosisModel {
  readonly id: string;
  run(input: DiagnosisModelInput): Promise<DiagnosisModelOutput>;
}

const DiagnosisOutputSchema = z.object({
  rankedDifferentialIds: z.array(z.enum(DIFFERENTIAL_IDS)).min(1).max(DIFFERENTIAL_IDS.length),
  likelihoods: z.array(z.object({ id: z.enum(DIFFERENTIAL_IDS), level: z.enum(["alta", "media", "baja"]) })).max(DIFFERENTIAL_IDS.length).optional(),
});

export function gatewayDiagnosisModel(modelId = process.env.TRIAGE_DIAGNOSIS_MODEL || DEFAULT_TRIAGE_MODEL): DiagnosisModel {
  return {
    id: "gateway:" + modelId,
    async run(input) {
      const result = await generateText({
        model: llmModelFor(modelId),
        system:
          "Sos un asistente de un pediatra. Con los hechos estructurados de un triage, las respuestas del banco de preguntas " +
          "y la posterior bayesiana de la política Jev (borrador), ordená por plausibilidad los 3 diagnósticos diferenciales " +
          "más probables eligiendo SOLO ids de la lista de candidatos, coherente con la evidencia, y asigná a cada uno una " +
          "plausibilidad cualitativa (alta, media o baja) en likelihoods. No escribas texto libre.",
        prompt: JSON.stringify({ ageMonths: input.ageMonths, weightKg: input.weightKg, facts: input.facts, bankAnswers: input.bankAnswers ?? [], jevPosterior: input.posterior ?? [], candidates: input.candidates }),
        output: Output.object({ schema: DiagnosisOutputSchema }),
        maxRetries: 0,
        abortSignal: input.signal,
      });
      return result.output;
    },
  };
}

export function diagnosisModelFromEnv(env: Record<string, string | undefined> = process.env): DiagnosisModel | null {
  return hasGatewayAuth(env) ? gatewayDiagnosisModel(env.TRIAGE_DIAGNOSIS_MODEL || DEFAULT_TRIAGE_MODEL) : null;
}

/** Ids fuera de los candidatos del paciente (o repetidos) se descartan y se cuentan como citas rechazadas. */
function fromModel(out: DiagnosisModelOutput, candidates: Map<DifferentialId, Omit<ProposedDifferential, "rank">>, posterior: ReadonlyMap<string, number>): { full: Omit<ProposedDifferential, "rank">[]; rejected: number } {
  const parsed = DiagnosisOutputSchema.parse(out);
  const picked: Omit<ProposedDifferential, "rank">[] = [];
  let rejected = 0;
  for (const id of parsed.rankedDifferentialIds) {
    const d = candidates.get(id);
    if (!d || picked.some((p) => p.id === id)) rejected++;
    else picked.push({ ...d, level: parsed.likelihoods?.find((l) => l.id === id)?.level ?? null });
  }
  if (picked.length === 0) throw new Error("el modelo no eligió ningún diferencial válido");
  // Completa con la posterior de Jev: siempre hay 3 para elegir, y los mustNotMiss nunca se pierden (quedan «a descartar»).
  for (const id of posteriorOrder(posterior)) {
    const d = candidates.get(id);
    if (d && !picked.some((p) => p.id === id)) picked.push(d);
  }
  return { full: picked, rejected };
}

export interface ProposalOptions {
  readonly model?: DiagnosisModel | null;
  readonly timeoutMs?: number;
}

export interface ProposalResult {
  readonly proposal: DiagnosisProposal;
  readonly proposalHash: string;
  readonly proposalId: string;
  readonly modelError: string | null;
}

/** Hash determinístico de la propuesta completa (JSON canónico). */
export function computeProposalHash(proposal: DiagnosisProposal): string {
  return sha256Hex(canonicalJson(proposal));
}

export async function generateDiagnosisProposal(ctx: DiagnosisContext, options: ProposalOptions = {}): Promise<ProposalResult> {
  if (!ctx.decision.canProceedToDiagnosis) throw new Error("generateDiagnosisProposal: el caso no tiene permiso de diagnóstico");
  const facts = factsOf(ctx.decision);
  const dosing = computeDosing(ctx.base);
  const treatments = applicableTreatments(facts, dosing);
  const candidates = candidateDifferentials(facts, ctx.base.ageMonths);
  const bankAnswers = ctx.bankAnswers ?? [];
  const jev = jevForDecision(ctx.decision, ctx.base.ageMonths, bankAnswers);
  const posterior = new Map(jev.posterior.map((p) => [p.id as string, p.probability]));
  let full: Omit<ProposedDifferential, "rank">[] = deterministicDifferentials(facts, ctx.base.ageMonths, posterior);
  let mode: ProposalMode = "deterministic_demo";
  let model: string | null = null;
  let rejectedCitations = 0;
  let modelError: string | null = null;

  if (options.model) {
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? 10_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const out = await Promise.race([
        options.model.run({
          ageMonths: ctx.base.ageMonths,
          weightKg: ctx.base.weightKg,
          facts: ctx.decision.normalizedFacts,
          candidates: [...candidates.values()].map((d) => ({ id: d.id as DifferentialId, label: d.label })),
          posterior: jev.posterior.filter((p) => candidates.has(p.id as DifferentialId)).map((p) => ({ id: p.id, probability: p.probability })),
          bankAnswers: bankAnswers.map((a) => ({ question: jevQuestion(a.questionId)?.text ?? a.questionId, answer: a.answer === "yes" ? "sí" : a.answer === "no" ? "no" : "no sabe" })),
          signal: controller.signal,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error("timeout del modelo (" + timeoutMs + " ms)"));
          }, timeoutMs);
        }),
      ]);
      const sanitized = fromModel(out, candidates, posterior);
      full = sanitized.full;
      rejectedCitations = sanitized.rejected;
      mode = "llm";
      model = options.model.id;
    } catch (e) {
      modelError = e instanceof Error ? redactSecrets(e.message).slice(0, 200) : "error del modelo";
    } finally {
      clearTimeout(timer);
    }
  }

  const { differentials, ruleOut } = topWithRuleOut(full);
  const proposal: DiagnosisProposal = {
    proposalVersion: PROPOSAL_VERSION,
    caseId: ctx.caseId,
    revision: ctx.revision,
    headHash: ctx.headHash,
    decisionHash: computeDecisionHash(ctx.decision),
    protocolSha256: ctx.decision.protocolSha256,
    mode,
    model,
    differentials,
    treatments,
    plans: plansFor(differentials, treatments, ctx.base.ageMonths),
    dosing,
    ruleOut,
    jev: {
      policyVersion: jev.policyVersion,
      tableHash: jev.tableHash,
      jevHash: jev.jevHash,
      stopReason: jev.stopReason,
      bankAnswers: [...bankAnswers],
      posterior: jev.posterior.map((p) => ({ id: p.id, probability: p.probability })),
    },
    dosingCatalogVersion: DOSING_CATALOG_VERSION,
    dataGaps: DATA_GAPS,
    rejectedCitations,
    draftPendingClinicalReview: true,
    disclaimer: DIAGNOSIS_DISCLAIMER,
  };
  const proposalHash = computeProposalHash(proposal);
  return { proposal, proposalHash, proposalId: "prop_" + proposalHash.slice(0, 16), modelError };
}

/** Modelo de diagnóstico por pedido: con BYOK usa la key del visitante; si no, lo que diga el entorno. */
export function diagnosisModelForRequest(env: Record<string, string | undefined> = process.env): DiagnosisModel | null {
  return currentByok() ? gatewayDiagnosisModel(env.TRIAGE_DIAGNOSIS_MODEL || DEFAULT_TRIAGE_MODEL) : diagnosisModelFromEnv(env);
}
