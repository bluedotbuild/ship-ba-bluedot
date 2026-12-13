/**
 * Fixture del caso demo: Lucas, 8 meses, 8,5 kg (domingo 13/12/2026).
 *
 * Sirve para que el frontend (Fede) desarrolle contra el contrato con mocks desde el minuto 1.
 * NO es lógica de producción: los veredictos, hashes y dosis están precalculados a mano
 * y el PR de integración (feat/integration-e2e) los apaga.
 *
 * Línea de tiempo (hora Buenos Aires, -03:00):
 *   03:00  consulta del padre → breaker en verde (collecting), se pide medir tiraje
 *   03:00  el padre elige "No se le hunden" → READY_FOR_DOCTOR (rama C)
 *   03:01  frontier propone diferenciales; el pediatra aprueba en 1 click, check-in a +6 h
 *   09:00  "Simular +6h": mismo widget, "Ahora sí se le hunden" → breaker B_URGENT → Pager
 */
import { CONTRACT_VERSION } from "../common";
import type { ProviderKind } from "../common";
import type { PatientBase } from "../patient";
import type { Completeness, SlotObservation } from "../slots";
import type { ProtocolRef, TriageVerdict, PagerAlert } from "../breaker";
import type { GenerativeWidgetSpec } from "../widgets";
import type { IntakeTurn, NextTurnDirective, TurnAnswer } from "../turns";
import type { DiagnosisProposal, DoctorApproval, TreatmentPlan } from "../diagnosis";
import type { DoctorUpdate, FollowUpCheck } from "../followup";
import type { IntakeState } from "../state";
import type { StreamEvent } from "../api";

export const LUCAS_CASE_ID = "case-lucas-8m";
export const LUCAS_DOCTOR_ID = "doctor-pablo";
export const LUCAS_PAGER_EVENT_ID = "pager-lucas-001";
export const LUCAS_CONSULT_TEXT =
  "Tose desde ayer, tiene 38,2 y le conté 36 respiraciones por minuto";

const T0 = "2026-12-13T03:00:00-03:00";
const T_ANSWER = "2026-12-13T03:00:40-03:00";
const T_DX = "2026-12-13T03:01:10-03:00";
const T_DECISION = "2026-12-13T03:01:25-03:00";
const T_FU = "2026-12-13T09:00:20-03:00";
const T_FU_ANSWER = "2026-12-13T09:00:50-03:00";

/** Hash de FIXTURE (sha256 de "pediatric-fever-respiratory@fixture-2026-12-13"), no el del protocolo real. */
export const LUCAS_PROTOCOL: ProtocolRef = {
  id: "pediatric-fever-respiratory",
  version: "fixture-2026-12-13",
  sha256: "667757899f4af9caa2a9a76c3fdb0c8d1eeeafa222700c9bccf79f324d8b1694",
  draftPendingClinicalReview: true,
};

export const LUCAS_BASE: PatientBase = {
  childName: "Lucas",
  birthDate: "2026-04-13T00:00:00-03:00",
  ageMonths: 8,
  weightKg: 8.5,
  conditions: [],
  allergies: [],
};

/** Micro-tutorial de tiraje intercostal (catálogo cerrado: contenido pre-aprobado). */
export const LUCAS_RETRACTIONS_WIDGET: GenerativeWidgetSpec = {
  kind: "retractions_visual",
  examples: [
    {
      id: "ret-absent",
      label: "Sin tiraje: el pecho sube y baja parejo",
      assetId: "tutorial/retractions-absent",
      present: false,
    },
    {
      id: "ret-present",
      label: "Con tiraje: se le hunden las costillas al respirar",
      assetId: "tutorial/retractions-present-ribs",
      present: true,
    },
    {
      id: "ret-present-sternum",
      label: "Con tiraje: se le hunde el hueco arriba del esternón",
      assetId: "tutorial/retractions-present-sternum",
      present: true,
    },
  ],
  steps: [
    {
      title: "Desvestilo del pecho",
      body: "Con el bebé tranquilo y el pecho al aire, mirá cómo respira durante 10 segundos.",
      durationSec: 10,
    },
    {
      title: "Mirá entre las costillas",
      body: "El tiraje es cuando la piel entre las costillas o arriba del esternón se hunde cada vez que inspira.",
      assetId: "tutorial/retractions-present-ribs",
    },
    {
      title: "Elegí la foto que más se parece",
      body: "Si no estás seguro, elegí \"No sé\": Upa lo trata con cautela y se lo avisa al pediatra.",
    },
  ],
};

const fact = (
  id: string,
  slot: SlotObservation["slot"],
  value: SlotObservation["value"],
  confidence: number,
  quote: string | null,
  source: SlotObservation["source"],
  extractedBy: ProviderKind,
  observedAt: string,
  turnId: string,
): SlotObservation => ({ id, slot, value, confidence, quote, source, extractedBy, observedAt, turnId, accepted: true });

export const LUCAS_FACT_AGE = fact("f-age", "age_months", 8, 1, "Fecha de nacimiento: 13/04/2026", "base_profile", "deterministic", T0, "t-base");
export const LUCAS_FACT_TEMP = fact("f-temp", "temperature_c", 38.2, 0.97, "tiene 38,2", "parent_text", "frontier", T0, "t-consult");
export const LUCAS_FACT_RR = fact("f-rr", "respiratory_rate", 36, 0.92, "le conté 36 respiraciones por minuto", "parent_text", "frontier", T0, "t-consult");
export const LUCAS_FACT_RETRACTIONS_ABSENT = fact(
  "f-ret-0",
  "intercostal_retractions",
  false,
  0.95,
  "medido: eligió «Sin tiraje: el pecho sube y baja parejo»",
  "measured_widget",
  "deterministic",
  T_ANSWER,
  "t-measure-0",
);
export const LUCAS_FACT_RETRACTIONS_PRESENT = fact(
  "f-ret-6h",
  "intercostal_retractions",
  true,
  0.95,
  "medido: eligió «Con tiraje: se le hunden las costillas al respirar»",
  "followup",
  "deterministic",
  T_FU_ANSWER,
  "t-fu1-0",
);

const REQUIRED_TOTAL = 4; // age_months, temperature_c, respiratory_rate, intercostal_retractions

const completenessOpen: Completeness = {
  requiredFilled: 3,
  requiredTotal: REQUIRED_TOTAL,
  missingSlots: ["intercostal_retractions"],
  flippableSlots: ["intercostal_retractions"],
  isComplete: false,
  lowConfidence: [],
  turnsUsed: 1,
  turnBudget: 8,
};
const completenessDone: Completeness = {
  requiredFilled: REQUIRED_TOTAL,
  requiredTotal: REQUIRED_TOTAL,
  missingSlots: [],
  flippableSlots: [],
  isComplete: true,
  lowConfidence: [],
  turnsUsed: 2,
  turnBudget: 8,
};

const verdictCollecting: TriageVerdict = {
  status: "collecting",
  branch: null,
  engineState: "COLLECTING_FACTS",
  triggeredRuleId: null,
  triggeredReason: null,
  potentialRuleId: null,
  urgentGuidance: null,
  pagerEventId: null,
  protocol: LUCAS_PROTOCOL,
  evaluatedAtTurn: 1,
  latencyMs: 3,
  ranOn: "device",
};
const verdictReady: TriageVerdict = {
  ...verdictCollecting,
  status: "ready",
  branch: "C_READY_FOR_DX",
  engineState: "READY_FOR_DOCTOR",
  evaluatedAtTurn: 2,
  latencyMs: 2,
};
const verdictTripped: TriageVerdict = {
  ...verdictCollecting,
  status: "tripped",
  branch: "B_URGENT",
  engineState: "URGENT_ESCALATION",
  triggeredRuleId: "RESP_RETRACTIONS",
  triggeredReason: "Tiraje intercostal en un bebé de 8 meses",
  urgentGuidance:
    "Lucas necesita ir ahora a una guardia. Mantenelo sentado, abrigado y no le des nada por boca hasta que lo vea un médico.",
  pagerEventId: LUCAS_PAGER_EVENT_ID,
  evaluatedAtTurn: 3,
  latencyMs: 3,
};

const directiveMeasure: NextTurnDirective = {
  caseId: LUCAS_CASE_ID,
  turnId: "t-measure-0",
  revision: 2,
  index: 0,
  type: "measure",
  origin: "protocol",
  targetSlots: ["intercostal_retractions"],
  prompt: "¿Sabés qué es el tiraje? Upa te enseña a mirarlo. Fijate cómo respira Lucas y elegí la imagen que más se parece.",
  widget: LUCAS_RETRACTIONS_WIDGET,
  clinicalRationale: {
    forParent: "Con tos y respiración rápida, mirar el tiraje ayuda a saber si Lucas está haciendo fuerza para respirar.",
    forDoctor: "Slot faltante que puede cambiar la rama: intercostal_retractions (regla de urgencia del protocolo).",
    expectedFlip: true,
  },
  completeness: completenessOpen,
  safety: verdictCollecting,
  plannedBy: "frontier",
};
const directiveDone: NextTurnDirective = {
  caseId: LUCAS_CASE_ID,
  turnId: "t-done-1",
  revision: 4,
  index: 1,
  type: "done",
  origin: "protocol",
  targetSlots: [],
  prompt: "Listo, ya tenemos lo necesario. Un pediatra revisa el caso de Lucas.",
  widget: null,
  clinicalRationale: {
    forParent: "Ninguna respuesta más cambiaría la decisión del protocolo.",
    forDoctor: "flippableSlots vacío y slots requeridos completos.",
    expectedFlip: false,
  },
  completeness: completenessDone,
  safety: verdictReady,
  plannedBy: "deterministic",
};
const answerMeasure: TurnAnswer = {
  caseId: LUCAS_CASE_ID,
  turnId: "t-measure-0",
  revision: 2,
  clientMutationId: "cm-lucas-0001",
  answeredAt: T_ANSWER,
  payload: { kind: "measure_retractions", selectedExampleId: "ret-absent", present: false },
};

export const LUCAS_TREATMENT: TreatmentPlan = {
  id: "plan-lucas-001",
  summary: "Cuadro compatible con bronquiolitis leve: manejo en casa con control a las 6 h.",
  // doseMg = calculatePediatricDose("paracetamol", 8,5 kg) de @upa/triage-core: 127,5 mg redondeado HACIA ABAJO a 1 mg.
  meds: [{ name: "Paracetamol", doseMgPerKg: 15, doseMg: 127, everyHours: 6, days: 2 }],
  homeCare: ["Lavados nasales con suero fisiológico antes de comer", "Ofrecer el pecho o la mamadera en tomas más chicas y frecuentes"],
  returnPrecautions: ["Si se le hunden las costillas al respirar", "Si rechaza las tomas o está muy dormido"],
  followUp: { checkInsAtHours: [6], watchSlots: ["intercostal_retractions", "respiratory_rate", "feeding_refusal_or_lethargy"] },
};

export const LUCAS_DIAGNOSIS: DiagnosisProposal = {
  caseId: LUCAS_CASE_ID,
  revision: 4,
  model: "fixture/frontier",
  createdAt: T_DX,
  protocol: LUCAS_PROTOCOL,
  differentials: [
    {
      id: "dx-bronquiolitis",
      label: "Bronquiolitis leve",
      rank: 1,
      probability: 0.6,
      reasoning: "Tos de un día, fiebre 38,2 °C y frecuencia respiratoria de 36 rpm, sin tiraje.",
      supportingFactIds: ["f-temp", "f-rr", "f-ret-0"],
      againstFactIds: [],
      mustNotMiss: false,
    },
    {
      id: "dx-neumonia",
      label: "Neumonía",
      rank: 2,
      probability: 0.2,
      reasoning: "Fiebre y tos: no se puede descartar sin examen físico; no hay tiraje ni taquipnea.",
      supportingFactIds: ["f-temp"],
      againstFactIds: ["f-rr", "f-ret-0"],
      mustNotMiss: true,
    },
  ],
  suggestedTreatment: LUCAS_TREATMENT,
  dataGaps: ["Saturación de oxígeno", "Auscultación pulmonar"],
  rejectedCitations: 0,
  status: "ok",
};

export const LUCAS_DECISION: DoctorApproval = {
  caseId: LUCAS_CASE_ID,
  revision: 4,
  doctorId: LUCAS_DOCTOR_ID,
  chosenDifferentialId: "dx-bronquiolitis",
  treatment: LUCAS_TREATMENT,
  decidedAt: T_DECISION,
};

const directiveFollowUp: NextTurnDirective = {
  caseId: LUCAS_CASE_ID,
  turnId: "t-fu1-0",
  revision: 6,
  index: 0,
  type: "measure",
  origin: "generative",
  targetSlots: ["intercostal_retractions"],
  prompt: "¿Cómo respira Lucas ahora? Mirá el pecho y elegí la imagen que más se parece.",
  widget: LUCAS_RETRACTIONS_WIDGET,
  clinicalRationale: {
    forParent: "Volvemos a mirar lo mismo que hace 6 horas para ver si cambió.",
    forDoctor: "Check-in +6 h: se repite la medición de tiraje del plan aprobado.",
    expectedFlip: true,
  },
  completeness: { ...completenessOpen, requiredFilled: 3, turnsUsed: 1 },
  safety: { ...verdictCollecting, evaluatedAtTurn: 3 },
  plannedBy: "frontier",
};
const answerFollowUp: TurnAnswer = {
  caseId: LUCAS_CASE_ID,
  turnId: "t-fu1-0",
  revision: 6,
  clientMutationId: "cm-lucas-0002",
  answeredAt: T_FU_ANSWER,
  payload: { kind: "measure_retractions", selectedExampleId: "ret-present", present: true },
};

export const LUCAS_DOCTOR_UPDATE: DoctorUpdate = {
  checkInId: "checkin-1",
  headline: "Lucas empeoró: ahora tiene tiraje. Urgencia disparada.",
  severity: "escalated",
  deltas: [{ slot: "intercostal_retractions", from: false, to: true }],
};

const checkInSleeping: FollowUpCheck = {
  caseId: LUCAS_CASE_ID,
  checkInId: "checkin-1",
  n: 1,
  scheduledAtHours: 6,
  simulatedNowHours: 0,
  status: "sleeping",
  eveSessionId: "eve-session-fixture-001",
  directives: [],
  answers: [],
  verdict: null,
  doctorUpdate: null,
};
const checkInEscalated: FollowUpCheck = {
  ...checkInSleeping,
  simulatedNowHours: 6,
  status: "escalated",
  directives: [directiveFollowUp],
  answers: [answerFollowUp],
  verdict: verdictTripped,
  doctorUpdate: LUCAS_DOCTOR_UPDATE,
};

const baseState = {
  caseId: LUCAS_CASE_ID,
  contractVersion: CONTRACT_VERSION,
  provider: "cloud" as const,
  base: LUCAS_BASE,
  consultText: LUCAS_CONSULT_TEXT,
};

/** 03:00 — el padre contó el cuadro; falta medir tiraje (breaker en verde, sigue recabando). */
export const LUCAS_STATE_QUESTIONING: IntakeState = {
  ...baseState,
  revision: 2,
  phase: "questioning",
  turns: [{ directive: directiveMeasure, answer: null }],
  facts: [LUCAS_FACT_AGE, LUCAS_FACT_TEMP, LUCAS_FACT_RR],
  breaker: verdictCollecting,
  completeness: completenessOpen,
  diagnosis: null,
  decision: null,
  followUps: [],
  simulatedNowHours: 0,
};

const turnsAnswered: IntakeTurn[] = [
  { directive: directiveMeasure, answer: answerMeasure },
  { directive: directiveDone, answer: null },
];

/** 03:01 — tiraje negativo, nada puede cambiar la rama: READY_FOR_DOCTOR y propuesta del frontier. */
export const LUCAS_STATE_AWAITING_DOCTOR: IntakeState = {
  ...baseState,
  revision: 4,
  phase: "awaiting_doctor",
  turns: turnsAnswered,
  facts: [LUCAS_FACT_AGE, LUCAS_FACT_TEMP, LUCAS_FACT_RR, LUCAS_FACT_RETRACTIONS_ABSENT],
  breaker: verdictReady,
  completeness: completenessDone,
  diagnosis: LUCAS_DIAGNOSIS,
  decision: null,
  followUps: [],
  simulatedNowHours: 0,
};

/** 03:01 — el pediatra aprobó; el agente durable duerme hasta +6 h. */
export const LUCAS_STATE_FOLLOWING_UP: IntakeState = {
  ...LUCAS_STATE_AWAITING_DOCTOR,
  revision: 5,
  phase: "following_up",
  decision: LUCAS_DECISION,
  followUps: [checkInSleeping],
};

/** 09:00 (simulado) — el tiraje apareció: el mismo breaker dispara B_URGENT y suena el Pager. */
export const LUCAS_STATE_ESCALATED: IntakeState = {
  ...LUCAS_STATE_FOLLOWING_UP,
  revision: 8,
  phase: "escalated",
  facts: [
    LUCAS_FACT_AGE,
    LUCAS_FACT_TEMP,
    LUCAS_FACT_RR,
    LUCAS_FACT_RETRACTIONS_ABSENT,
    LUCAS_FACT_RETRACTIONS_PRESENT,
  ],
  breaker: verdictTripped,
  followUps: [checkInEscalated],
  simulatedNowHours: 6,
};

/** Estados en orden cronológico, para recorrer la demo con un slider o un botón "siguiente". */
export const LUCAS_STATES = [
  LUCAS_STATE_QUESTIONING,
  LUCAS_STATE_AWAITING_DOCTOR,
  LUCAS_STATE_FOLLOWING_UP,
  LUCAS_STATE_ESCALATED,
] as const;

const pager = (state: PagerAlert["state"]): StreamEvent => ({
  type: "pager",
  data: { pagerEventId: LUCAS_PAGER_EVENT_ID, ruleId: "RESP_RETRACTIONS", state },
});

/** Secuencia SSE del caso completo, en el orden en que la emitiría el backend. */
export const LUCAS_STREAM_EVENTS: StreamEvent[] = [
  { type: "facts", data: [LUCAS_FACT_AGE, LUCAS_FACT_TEMP, LUCAS_FACT_RR] },
  { type: "breaker", data: verdictCollecting },
  { type: "directive", data: directiveMeasure },
  { type: "facts", data: [LUCAS_FACT_RETRACTIONS_ABSENT] },
  { type: "breaker", data: verdictReady },
  { type: "directive", data: directiveDone },
  { type: "diagnosis.delta", textDelta: "Bronquiolitis leve (1°); neumonía como diagnóstico que no hay que perder…" },
  { type: "diagnosis.proposed", data: LUCAS_DIAGNOSIS },
  { type: "doctor.decided", data: LUCAS_DECISION },
  { type: "followup.checkin", data: checkInSleeping },
  { type: "clock", simulatedNowHours: 6 },
  { type: "directive", data: directiveFollowUp },
  { type: "facts", data: [LUCAS_FACT_RETRACTIONS_PRESENT] },
  { type: "breaker", data: verdictTripped },
  pager("sent"),
  pager("delivered"),
  { type: "followup.update", data: LUCAS_DOCTOR_UPDATE },
  { type: "followup.checkin", data: checkInEscalated },
  pager("acked"),
];
