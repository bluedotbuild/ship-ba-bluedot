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

const DEMO_ORDER: readonly DifferentialId[] = ["dx-bronquiolitis-leve", "dx-ivas", "dx-neumonia", "dx-itu"];

const ranked = (list: Omit<ProposedDifferential, "rank">[]): ProposedDifferential[] => list.map((d, i) => ({ ...d, rank: i + 1 }));

/** Generador clínico estructurado de DEMO (sin LLM): reglas simples y explícitas, marcado como borrador. */
export function deterministicDifferentials(facts: Facts, ageMonths: number): ProposedDifferential[] {
  const candidates = candidateDifferentials(facts, ageMonths);
  return ranked(DEMO_ORDER.flatMap((id) => (candidates.has(id) ? [candidates.get(id)!] : [])));
}

// ───────────────────────── modo LLM (opcional) ─────────────────────────

export interface DiagnosisModelInput {
  readonly ageMonths: number;
  readonly weightKg: number;
  readonly facts: readonly { readonly slot: FactSlotId; readonly value: number | boolean }[];
  /** Ids del catálogo cerrado aplicables a este paciente: el modelo solo elige y ordena entre estos. */
  readonly candidates: readonly { readonly id: DifferentialId; readonly label: string }[];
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
        model: modelId,
        system:
          "Sos un asistente de un pediatra. Con los hechos estructurados de un triage, ordená por plausibilidad de 2 a 4 " +
          "diagnósticos diferenciales eligiendo SOLO ids de la lista de candidatos, y asigná a cada uno una plausibilidad " +
          "cualitativa (alta, media o baja) en likelihoods. No escribas texto libre.",
        prompt: JSON.stringify({ ageMonths: input.ageMonths, weightKg: input.weightKg, facts: input.facts, candidates: input.candidates }),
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
function fromModel(out: DiagnosisModelOutput, candidates: Map<DifferentialId, Omit<ProposedDifferential, "rank">>): { differentials: ProposedDifferential[]; rejected: number } {
  const parsed = DiagnosisOutputSchema.parse(out);
  const picked: Omit<ProposedDifferential, "rank">[] = [];
  let rejected = 0;
  for (const id of parsed.rankedDifferentialIds) {
    const d = candidates.get(id);
    if (!d || picked.some((p) => p.id === id)) rejected++;
    else picked.push({ ...d, level: parsed.likelihoods?.find((l) => l.id === id)?.level ?? null });
  }
  // Los mustNotMiss del catálogo nunca se pierden por el ranking del modelo.
  for (const d of candidates.values()) if (d.mustNotMiss && !picked.some((p) => p.id === d.id)) picked.push(d);
  if (picked.length === 0) throw new Error("el modelo no eligió ningún diferencial válido");
  return { differentials: ranked(picked), rejected };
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
          candidates: [...candidates.values()].map((d) => ({ id: d.id as DifferentialId, label: d.label })),
          signal: controller.signal,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error("timeout del modelo (" + timeoutMs + " ms)"));
          }, timeoutMs);
        }),
      ]);
      const sanitized = fromModel(out, candidates);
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
    plans: plansFor(differentials, treatments, ctx.base.ageMonths),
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
