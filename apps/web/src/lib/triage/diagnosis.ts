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
} from "@upa/triage-core";
import { DEFAULT_TRIAGE_MODEL } from "./extractor";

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
  readonly reasoning: string;
  readonly supportingSlots: readonly FactSlotId[];
  readonly againstSlots: readonly FactSlotId[];
  readonly mustNotMiss: boolean;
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
  readonly dosing: readonly DosingEntry[];
  readonly dosingCatalogVersion: string;
  readonly dataGaps: readonly string[];
  /** Citas del LLM a slots sin evidencia, descartadas. */
  readonly rejectedCitations: number;
  readonly draftPendingClinicalReview: true;
  readonly disclaimer: string;
}

export interface DiagnosisContext {
  readonly caseId: string;
  readonly revision: number;
  readonly headHash: string;
  readonly decision: DecisionPayloadV2;
  readonly base: PatientBase;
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
  return out;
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

/** Generador clínico estructurado de DEMO (sin LLM): reglas simples y explícitas, marcado como borrador. */
export function deterministicDifferentials(facts: Facts, ageMonths: number): ProposedDifferential[] {
  const temp = facts.get("temperature_c");
  const febrile = typeof temp === "number" && temp >= 38;
  const tempTxt = typeof temp === "number" ? String(temp).replace(".", ",") + " °C" : "temperatura sin dato";
  const rr = facts.get("respiratory_rate");
  const rrTxt = typeof rr === "number" ? rr + " rpm" : "FR sin dato";
  const noRetractions = facts.get("intercostal_retractions") === false;
  const out: Omit<ProposedDifferential, "rank">[] = [];
  if (ageMonths < 24) {
    out.push({
      id: "dx-bronquiolitis-leve",
      label: "Bronquiolitis leve / infección respiratoria baja viral leve",
      probability: null,
      reasoning: "Lactante de " + ageMonths + " meses con " + tempTxt + " y " + rrTxt + (noRetractions ? ", sin tiraje" : "") + ": cuadro respiratorio sin signos de gravedad del protocolo.",
      supportingSlots: (["temperature_c", "respiratory_rate", "intercostal_retractions"] as FactSlotId[]).filter((s) => facts.has(s)),
      againstSlots: [],
      mustNotMiss: false,
    });
  }
  out.push({
    id: "dx-ivas",
    label: "Infección respiratoria alta viral",
    probability: null,
    reasoning: (febrile ? "Fiebre (" + tempTxt + ") " : "Cuadro ") + "con frecuencia respiratoria por debajo del umbral de taquipnea para la edad.",
    supportingSlots: (["temperature_c", "respiratory_rate"] as FactSlotId[]).filter((s) => facts.has(s)),
    againstSlots: [],
    mustNotMiss: false,
  });
  out.push({
    id: "dx-neumonia",
    label: "Neumonía",
    probability: null,
    reasoning: "No se puede descartar sin examen físico ni saturación; no hay taquipnea ni tiraje según el protocolo.",
    supportingSlots: febrile ? ["temperature_c"] : [],
    againstSlots: (["respiratory_rate", "intercostal_retractions"] as FactSlotId[]).filter((s) => facts.has(s)),
    mustNotMiss: true,
  });
  if (febrile && ageMonths < 24) {
    out.push({
      id: "dx-itu",
      label: "Infección urinaria (fiebre sin foco claro en el lactante)",
      probability: null,
      reasoning: "En menores de 2 años con fiebre, la infección urinaria es un diagnóstico que no hay que perder si el foco respiratorio no la explica.",
      supportingSlots: ["temperature_c"],
      againstSlots: [],
      mustNotMiss: true,
    });
  }
  return out.map((d, i) => ({ ...d, rank: i + 1 }));
}

// ───────────────────────── modo LLM (opcional) ─────────────────────────

export interface DiagnosisModelInput {
  readonly ageMonths: number;
  readonly weightKg: number;
  readonly facts: readonly { readonly slot: FactSlotId; readonly value: number | boolean }[];
  readonly allowedTreatmentIds: readonly string[];
  readonly signal: AbortSignal;
}

export interface DiagnosisModelOutput {
  readonly differentials: readonly {
    readonly label: string;
    readonly reasoning: string;
    readonly supportingSlots: readonly string[];
    readonly againstSlots: readonly string[];
    readonly mustNotMiss: boolean;
  }[];
}

export interface DiagnosisModel {
  readonly id: string;
  run(input: DiagnosisModelInput): Promise<DiagnosisModelOutput>;
}

const DiagnosisOutputSchema = z.object({
  differentials: z
    .array(
      z.object({
        label: z.string().min(1).max(120),
        reasoning: z.string().min(1).max(600),
        supportingSlots: z.array(z.string()).max(17),
        againstSlots: z.array(z.string()).max(17),
        mustNotMiss: z.boolean(),
      }),
    )
    .min(1)
    .max(5),
});

export function gatewayDiagnosisModel(modelId = process.env.TRIAGE_DIAGNOSIS_MODEL || DEFAULT_TRIAGE_MODEL): DiagnosisModel {
  return {
    id: "gateway:" + modelId,
    async run(input) {
      const result = await generateText({
        model: modelId,
        system:
          "Sos un asistente de un pediatra. Con los hechos estructurados de un triage (no chat crudo) proponé de 2 a 4 diagnósticos " +
          "diferenciales en español rioplatense, ordenados por plausibilidad, marcando mustNotMiss los graves que no hay que perder. " +
          "Citá solo slots presentes en los hechos. NO indiques dosis ni medicamentos: eso lo calcula otro sistema.",
        prompt: JSON.stringify({ ageMonths: input.ageMonths, weightKg: input.weightKg, facts: input.facts }),
        output: Output.object({ schema: DiagnosisOutputSchema }),
        maxRetries: 0,
        abortSignal: input.signal,
      });
      return result.output;
    },
  };
}

export function diagnosisModelFromEnv(env: Record<string, string | undefined> = process.env): DiagnosisModel | null {
  return env.AI_GATEWAY_API_KEY ? gatewayDiagnosisModel(env.TRIAGE_DIAGNOSIS_MODEL || DEFAULT_TRIAGE_MODEL) : null;
}

/**
 * El LLM no puede indicar medicamentos ni dosis, ni siquiera en texto libre: si aparece uno, se descarta toda su salida
 * y se usa el generador determinístico (la indicación sale del catálogo cerrado + calculatePediatricDose).
 */
const PRESCRIPTION_TEXT = /\b\d+(?:[.,]\d+)?\s*(?:mg|ml|mcg|µg|g|gotas|cc|comprimidos?)\b|mg\s*\/\s*kg|\bdosis\b|paracetamol|acetaminof|ibuprofeno|ibuprofen|amoxicilina|antibi[oó]tico|salbutamol|corticoide|dipirona|aspirina|cada\s+\d+\s*(?:h|hs|horas)\b/i;

export function containsPrescription(text: string): boolean {
  return PRESCRIPTION_TEXT.test(text);
}

function sanitizeModel(out: DiagnosisModelOutput, facts: Facts): { differentials: ProposedDifferential[]; rejected: number } {
  if (out.differentials.some((d) => containsPrescription(d.label) || containsPrescription(d.reasoning))) {
    throw new Error("el modelo incluyó medicación o dosis en texto libre: se descarta su salida");
  }
  let rejected = 0;
  const cite = (slots: readonly string[]): FactSlotId[] => {
    const ok: FactSlotId[] = [];
    for (const s of slots) {
      const parsed = FactSlotIdSchema.safeParse(s);
      if (parsed.success && facts.has(parsed.data) && !ok.includes(parsed.data)) ok.push(parsed.data);
      else rejected++;
    }
    return ok;
  };
  const differentials = out.differentials.slice(0, 5).map((d, i) => ({
    id: "dx-llm-" + (i + 1),
    label: d.label.trim(),
    rank: i + 1,
    probability: null,
    reasoning: d.reasoning.trim(),
    supportingSlots: cite(d.supportingSlots),
    againstSlots: cite(d.againstSlots),
    mustNotMiss: d.mustNotMiss,
  }));
  return { differentials, rejected };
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
  let differentials = deterministicDifferentials(facts, ctx.base.ageMonths);
  let mode: ProposalMode = "deterministic_demo";
  let model: string | null = null;
  let rejectedCitations = 0;
  let modelError: string | null = null;

  if (options.model) {
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? 15_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const out = await Promise.race([
        options.model.run({
          ageMonths: ctx.base.ageMonths,
          weightKg: ctx.base.weightKg,
          facts: ctx.decision.normalizedFacts,
          allowedTreatmentIds: treatments.map((t) => t.id),
          signal: controller.signal,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error("timeout del modelo (" + timeoutMs + " ms)"));
          }, timeoutMs);
        }),
      ]);
      const sanitized = sanitizeModel(DiagnosisOutputSchema.parse(out), facts);
      differentials = sanitized.differentials;
      rejectedCitations = sanitized.rejected;
      mode = "llm";
      model = options.model.id;
    } catch (e) {
      modelError = e instanceof Error ? e.message.slice(0, 200) : "error del modelo";
    } finally {
      clearTimeout(timer);
    }
  }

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
    dosing,
    dosingCatalogVersion: DOSING_CATALOG_VERSION,
    dataGaps: DATA_GAPS,
    rejectedCitations,
    draftPendingClinicalReview: true,
    disclaimer: DIAGNOSIS_DISCLAIMER,
  };
  const proposalHash = computeProposalHash(proposal);
  return { proposal, proposalHash, proposalId: "prop_" + proposalHash.slice(0, 16), modelError };
}
