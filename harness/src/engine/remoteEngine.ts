import { PanelOutputSchema } from "../core/schemas";
import type { Scenario } from "../fixtures/scenarios";
import { ALL_ROLES_ON, type Answer, type CaseState, type EngineContext, type PanelEngine, type PanelOutput, type Question } from "../core/types";
import {
  EngineOutputError,
  type CaregiverRequest,
  type CaregiverResponder,
  type CaregiverResponse,
  type CaregiverTransport,
  type PanelRequest,
  type PanelResponse,
  type PanelTransport,
} from "./types";

/** Motores remotos: apto navegador (sin imports de Node). Hablan con el proxy /api, que tiene la clave. */

/** Mismo prefijo en local (Hono) y en el monorepo (route handlers de Next). */
export const HARNESS_API = "/api/harness";

export type Health = { llm: boolean; model: string | null; maxTurns: number };

export class RemotePanelEngine implements PanelEngine {
  constructor(
    public readonly kind: "panel" | "baseline",
    private readonly transport: PanelTransport,
  ) {}

  async next(state: CaseState, ctx?: EngineContext): Promise<PanelOutput> {
    const res = await this.transport({
      engine: this.kind,
      state,
      roles: ctx?.roles ?? ALL_ROLES_ON,
      retryErrors: ctx?.retryErrors ?? [],
      readout: ctx?.readout ?? false,
      certaintyTarget: ctx?.certaintyTarget,
      turnsLeft: ctx?.turnsLeft,
      previousDifferential: ctx?.previousDifferential,
    });
    if (res.usage) ctx?.onUsage?.(res.usage);
    const parsed = PanelOutputSchema.safeParse(res.output);
    if (!parsed.success) {
      throw new EngineOutputError(
        parsed.error.issues.map((i) => `Esquema: ${i.path.join(".") || "(raíz)"}: ${i.message}`),
      );
    }
    return parsed.data;
  }
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const msg =
      data !== null && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export const fetchPanelTransport: PanelTransport = (req: PanelRequest) => postJson<PanelResponse>(`${HARNESS_API}/panel`, req);

export class RemoteCaregiver implements CaregiverResponder {
  constructor(
    private readonly scenarioId: string,
    private readonly transport: CaregiverTransport,
    /** Solo para escenarios propios: viaja en el pedido porque el servidor no lo conoce. */
    private readonly inlineScenario?: Scenario,
  ) {}

  async answer(question: Question, state: CaseState): Promise<Answer> {
    const res = await this.transport({
      scenario_id: this.scenarioId,
      question,
      state,
      ...(this.inlineScenario ? { scenario: this.inlineScenario } : {}),
    });
    return res.answer;
  }
}

export const fetchCaregiverTransport: CaregiverTransport = (req: CaregiverRequest) =>
  postJson<CaregiverResponse>(`${HARNESS_API}/caregiver`, req);

export async function fetchHealth(): Promise<Health> {
  const res = await fetch(`${HARNESS_API}/health`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as Health;
}
