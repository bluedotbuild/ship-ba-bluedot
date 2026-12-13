import { describe, expect, it } from "vitest";
import {
  API,
  CONTRACT_VERSION,
  FACT_SLOT_IDS,
  CompletenessSchema,
  DiagnosisProposalSchema,
  DoctorApprovalSchema,
  FollowUpCheckSchema,
  GenerativeWidgetSpecSchema,
  HealthResponseSchema,
  IntakeStateSchema,
  IntakeTurnSchema,
  NextTurnDirectiveSchema,
  PagerAlertSchema,
  PatientBaseSchema,
  ProviderModeSchema,
  SLOT_VALUE_DOMAINS,
  SlotObservationSchema,
  StreamEventSchema,
  slotValueIssue,
  TriageVerdictSchema,
  TurnAnswerSchema,
  type SlotObservation,
} from "../src";
import {
  LUCAS_BASE,
  LUCAS_DECISION,
  LUCAS_DIAGNOSIS,
  LUCAS_FACT_RR,
  LUCAS_PAGER_EVENT_ID,
  LUCAS_PROTOCOL,
  LUCAS_RETRACTIONS_WIDGET,
  LUCAS_STATES,
  LUCAS_STATE_ESCALATED,
  LUCAS_STATE_QUESTIONING,
  LUCAS_STREAM_EVENTS,
} from "../src/fixtures";

/** Snapshot temporal: para cada slot gana la observación más reciente, no la de mayor confianza. */
function latestBySlot(facts: SlotObservation[]): Map<string, SlotObservation> {
  const out = new Map<string, SlotObservation>();
  for (const f of facts) {
    const prev = out.get(f.slot);
    if (!prev || Date.parse(f.observedAt) >= Date.parse(prev.observedAt)) out.set(f.slot, f);
  }
  return out;
}

describe("contrato", () => {
  it("expone la versión y los 17 slots del protocolo", () => {
    expect(CONTRACT_VERSION).toBe("2026-12-13.1");
    expect(FACT_SLOT_IDS).toHaveLength(17);
    expect(new Set(FACT_SLOT_IDS).size).toBe(17);
  });

  it("ProviderMode solo acepta cloud y local", () => {
    expect(ProviderModeSchema.safeParse("cloud").success).toBe(true);
    expect(ProviderModeSchema.safeParse("local").success).toBe(true);
    expect(ProviderModeSchema.safeParse("hybrid").success).toBe(false);
  });

  it("las rutas HTTP del contrato usan métodos conocidos", () => {
    for (const route of Object.values(API)) {
      expect(["GET", "POST"]).toContain(route.method);
      expect(route.path.startsWith("/api/")).toBe(true);
    }
  });

  it("HealthResponse valida el payload de /api/health", () => {
    const ok = { ok: true, service: "upa-ship-ba", contractVersion: CONTRACT_VERSION, timestamp: "2026-12-13T12:00:00Z" };
    expect(HealthResponseSchema.safeParse(ok).success).toBe(true);
    expect(HealthResponseSchema.safeParse({ ...ok, ok: false }).success).toBe(false);
  });
});

describe("schemas rechazan datos inválidos", () => {
  it("PatientBase: peso positivo y fecha ISO", () => {
    expect(PatientBaseSchema.safeParse(LUCAS_BASE).success).toBe(true);
    expect(PatientBaseSchema.safeParse({ ...LUCAS_BASE, weightKg: 0 }).success).toBe(false);
    expect(PatientBaseSchema.safeParse({ ...LUCAS_BASE, birthDate: "13/04/2026" }).success).toBe(false);
  });

  it("SlotObservation: slot conocido y confianza 0..1", () => {
    const f = LUCAS_STATE_QUESTIONING.facts[0]!;
    expect(SlotObservationSchema.safeParse(f).success).toBe(true);
    expect(SlotObservationSchema.safeParse({ ...f, slot: "dolor_de_panza" }).success).toBe(false);
    expect(SlotObservationSchema.safeParse({ ...f, confidence: 1.2 }).success).toBe(false);
  });

  it("TriageVerdict: tripped exige rama B_URGENT; collecting exige rama null", () => {
    const v = LUCAS_STATE_ESCALATED.breaker;
    expect(TriageVerdictSchema.safeParse(v).success).toBe(true);
    expect(TriageVerdictSchema.safeParse({ ...v, branch: "C_READY_FOR_DX" }).success).toBe(false);
    expect(TriageVerdictSchema.safeParse({ ...v, triggeredRuleId: null }).success).toBe(false);
    const collecting = LUCAS_STATE_QUESTIONING.breaker;
    expect(TriageVerdictSchema.safeParse({ ...collecting, branch: "A_GUIDANCE" }).success).toBe(false);
    expect(TriageVerdictSchema.safeParse({ ...v, protocol: { ...LUCAS_PROTOCOL, sha256: "abc" } }).success).toBe(false);
  });

  it("Completeness: isComplete lo deriva de flippableSlots y required llenos", () => {
    const c = LUCAS_STATE_QUESTIONING.completeness;
    expect(CompletenessSchema.safeParse(c).success).toBe(true);
    expect(CompletenessSchema.safeParse({ ...c, isComplete: true }).success).toBe(false);
    expect(CompletenessSchema.safeParse({ ...c, requiredFilled: c.requiredTotal + 1 }).success).toBe(false);
  });

  it("GenerativeWidgetSpec: catálogo cerrado", () => {
    expect(GenerativeWidgetSpecSchema.safeParse(LUCAS_RETRACTIONS_WIDGET).success).toBe(true);
    expect(GenerativeWidgetSpecSchema.safeParse({ kind: "html_libre", html: "<b>x</b>" }).success).toBe(false);
    expect(GenerativeWidgetSpecSchema.safeParse({ ...LUCAS_RETRACTIONS_WIDGET, examples: [] }).success).toBe(false);
  });

  it("TurnAnswer: payload discriminado por kind", () => {
    const answer = LUCAS_STATE_ESCALATED.followUps[0]!.answers[0]!;
    expect(TurnAnswerSchema.safeParse(answer).success).toBe(true);
    expect(TurnAnswerSchema.safeParse({ ...answer, payload: { kind: "measure_retractions" } }).success).toBe(false);
    expect(TurnAnswerSchema.safeParse({ ...answer, clientMutationId: "" }).success).toBe(false);
  });

  it("PagerAlert: estados sent → delivered → acked", () => {
    const base = { pagerEventId: LUCAS_PAGER_EVENT_ID, ruleId: "intercostal_retractions" };
    for (const state of ["sent", "delivered", "acked"]) expect(PagerAlertSchema.safeParse({ ...base, state }).success).toBe(true);
    expect(PagerAlertSchema.safeParse({ ...base, state: "received" }).success).toBe(false);
  });
});

describe("fixture Lucas, 8 meses", () => {
  it("cada estado cumple IntakeState", () => {
    for (const state of LUCAS_STATES) {
      const parsed = IntakeStateSchema.safeParse(state);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });

  it("directivas, turnos, diagnóstico, aprobación y check-ins validan", () => {
    const awaiting = LUCAS_STATES[1];
    for (const turn of awaiting.turns) {
      expect(IntakeTurnSchema.safeParse(turn).success).toBe(true);
      expect(NextTurnDirectiveSchema.safeParse(turn.directive).success).toBe(true);
    }
    expect(DiagnosisProposalSchema.safeParse(LUCAS_DIAGNOSIS).success).toBe(true);
    expect(DoctorApprovalSchema.safeParse(LUCAS_DECISION).success).toBe(true);
    for (const check of LUCAS_STATE_ESCALATED.followUps) expect(FollowUpCheckSchema.safeParse(check).success).toBe(true);
  });

  it("todos los eventos SSE validan", () => {
    expect(LUCAS_STREAM_EVENTS.length).toBeGreaterThan(10);
    for (const ev of LUCAS_STREAM_EVENTS) {
      const parsed = StreamEventSchema.safeParse(ev);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });

  it("la revisión nunca retrocede y el caso es siempre Lucas", () => {
    const revisions = LUCAS_STATES.map((s) => s.revision);
    expect(revisions).toEqual([...revisions].sort((a, b) => a - b));
    expect(new Set(LUCAS_STATES.map((s) => s.caseId)).size).toBe(1);
    expect(LUCAS_STATES.every((s) => s.contractVersion === CONTRACT_VERSION)).toBe(true);
  });

  it("inicio leve: el breaker sigue recabando y el tiraje es el slot que puede cambiar la rama", () => {
    const s = LUCAS_STATE_QUESTIONING;
    expect(s.breaker.status).toBe("collecting");
    expect(s.breaker.branch).toBeNull();
    expect(s.completeness.flippableSlots).toEqual(["intercostal_retractions"]);
    expect(s.turns[0]!.directive.widget?.kind).toBe("retractions_visual");
  });

  it("tiraje negativo: READY_FOR_DOCTOR, diagnóstico con citas existentes y dosis calculada por peso", () => {
    const s = LUCAS_STATES[1];
    expect(s.breaker.engineState).toBe("READY_FOR_DOCTOR");
    expect(s.completeness.isComplete).toBe(true);
    const ids = new Set(s.facts.map((f) => f.id));
    for (const d of LUCAS_DIAGNOSIS.differentials) {
      for (const id of [...d.supportingFactIds, ...d.againstFactIds]) expect(ids.has(id), id).toBe(true);
    }
    expect(LUCAS_DIAGNOSIS.rejectedCitations).toBe(0);
    expect(LUCAS_DIAGNOSIS.differentials.some((d) => d.mustNotMiss)).toBe(true);
    for (const med of LUCAS_DECISION.treatment.meds) {
      // Redondeo determinístico hacia abajo a 1 mg (dosing.ts): nunca supera mg/kg, y pierde menos de 1 mg.
      const exact = med.doseMgPerKg * LUCAS_BASE.weightKg;
      expect(med.doseMg).toBeLessThanOrEqual(exact);
      expect(exact - med.doseMg).toBeLessThan(1);
      expect(Number.isInteger(med.doseMg)).toBe(true);
    }
    expect(LUCAS_DECISION.revision).toBe(LUCAS_DIAGNOSIS.revision);
  });

  it("+6 h: el tiraje más reciente gana al negativo viejo y dispara urgencia + Pager", () => {
    const s = LUCAS_STATE_ESCALATED;
    const latest = latestBySlot(s.facts).get("intercostal_retractions")!;
    expect(latest.value).toBe(true);
    const old = s.facts.find((f) => f.id === "f-ret-0")!;
    expect(old.value).toBe(false);
    expect(Date.parse(latest.observedAt)).toBeGreaterThan(Date.parse(old.observedAt));
    expect(s.phase).toBe("escalated");
    expect(s.simulatedNowHours).toBe(6);
    expect(s.breaker.status).toBe("tripped");
    expect(s.breaker.branch).toBe("B_URGENT");
    expect(s.breaker.triggeredRuleId).toBe("RESP_RETRACTIONS");
    expect(s.breaker.pagerEventId).toBe(LUCAS_PAGER_EVENT_ID);
    expect(s.followUps[0]!.doctorUpdate?.severity).toBe("escalated");
    expect(s.followUps[0]!.verdict).toEqual(s.breaker);
  });

  it("el stream termina con el Pager en acked, tras pasar por sent y delivered", () => {
    const pagerStates = LUCAS_STREAM_EVENTS.flatMap((e) => (e.type === "pager" ? [e.data.state] : []));
    expect(pagerStates).toEqual(["sent", "delivered", "acked"]);
  });

  it("el micro-tutorial de tiraje tiene ejemplos con y sin tiraje y etiquetas de texto", () => {
    const w = LUCAS_RETRACTIONS_WIDGET;
    if (w.kind !== "retractions_visual") throw new Error("widget inesperado");
    expect(w.examples.some((e) => e.present)).toBe(true);
    expect(w.examples.some((e) => !e.present)).toBe(true);
    for (const e of w.examples) expect(e.label.length).toBeGreaterThan(10);
  });
});

describe("rangos fisiológicos (PR #3)", () => {
  const base = { ...LUCAS_FACT_RR };
  const ok = (slot: string, value: unknown) =>
    SlotObservationSchema.safeParse({ ...base, slot, value }).success;
  it("respiratory_rate: 0..140 rpm, rechaza -1 y 141", () => {
    expect(ok("respiratory_rate", 36)).toBe(true);
    expect(ok("respiratory_rate", 0)).toBe(true);
    expect(ok("respiratory_rate", 140)).toBe(true);
    expect(ok("respiratory_rate", -1)).toBe(false);
    expect(ok("respiratory_rate", 141)).toBe(false);
    expect(slotValueIssue("respiratory_rate", -1)).toContain("fuera de rango");
  });
  it("temperature_c: 32..44 °C; age_months: 0..216; hours_without_urine: 0..168", () => {
    expect(ok("temperature_c", 38.2)).toBe(true);
    expect(ok("temperature_c", 31.9)).toBe(false);
    expect(ok("temperature_c", 44.1)).toBe(false);
    expect(ok("age_months", 216)).toBe(true);
    expect(ok("age_months", 217)).toBe(false);
    expect(ok("age_months", -1)).toBe(false);
    expect(ok("hours_without_urine", 169)).toBe(false);
  });
  it("tipos por slot: booleanos no aceptan strings ni números; numéricos no aceptan NaN/Infinity", () => {
    expect(ok("seizure", true)).toBe(true);
    expect(ok("seizure", "sí")).toBe(false);
    expect(ok("seizure", 1)).toBe(false);
    expect(ok("temperature_c", Number.NaN)).toBe(false);
    expect(ok("temperature_c", Number.POSITIVE_INFINITY)).toBe(false);
    expect(ok("temperature_c", "38")).toBe(false);
  });
  it("weightKg: 0,5..150 kg", () => {
    expect(PatientBaseSchema.safeParse({ ...LUCAS_BASE, weightKg: 0.5 }).success).toBe(true);
    expect(PatientBaseSchema.safeParse({ ...LUCAS_BASE, weightKg: 0.4 }).success).toBe(false);
    expect(PatientBaseSchema.safeParse({ ...LUCAS_BASE, weightKg: 150.1 }).success).toBe(false);
  });
  it("todo slot del catálogo tiene dominio declarado", () => {
    for (const slot of FACT_SLOT_IDS) expect(SLOT_VALUE_DOMAINS[slot], slot).toBeTruthy();
  });
});
