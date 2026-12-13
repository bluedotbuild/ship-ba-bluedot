import type { Scenario } from "../fixtures/scenarios";
import type { Answer, CaseState, EngineKind, PanelOutput, Question, RoleToggles, TokenUsage } from "../core/types";

/** Pedido al proxy LLM (POST /api/panel). Nunca incluye la clave. */
export type PanelRequest = {
  engine: "panel" | "baseline";
  state: CaseState;
  roles: RoleToggles;
  retryErrors: string[];
  /** Ver EngineContext.readout. */
  readout?: boolean;
  certaintyTarget?: number;
  turnsLeft?: number;
  previousDifferential?: { label: string; p: number }[];
};

/** Respuesta del proxy: PanelOutput (el baseline ya viene mapeado) + uso de tokens si existe. */
export type PanelResponse = { output: unknown; usage?: TokenUsage; model: string };

export type PanelTransport = (req: PanelRequest) => Promise<PanelResponse>;

/** Pedido al cuidador simulado LLM (POST /api/caregiver). Los hechos ocultos los resuelve el servidor por scenario_id. */
export type CaregiverRequest = {
  scenario_id: string;
  question: Question;
  state: CaseState;
  /** Escenario escrito por el usuario (no está en los fixtures del servidor). */
  scenario?: Scenario;
};
export type CaregiverResponse = { answer: Answer; usage?: TokenUsage };
export type CaregiverTransport = (req: CaregiverRequest) => Promise<CaregiverResponse>;

export interface CaregiverResponder {
  answer(question: Question, state: CaseState): Promise<Answer>;
}

export class EngineOutputError extends Error {
  constructor(public readonly issues: string[]) {
    super(issues.join("; "));
    this.name = "EngineOutputError";
  }
}

export type { EngineKind, PanelOutput };
