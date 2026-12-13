import { z } from "zod";
import { CaseStateSchema, QuestionSchema, RoleTogglesSchema } from "../src/core/schemas";
import { ALL_ROLES_ON } from "../src/core/types";
import { ScenarioSchema } from "../src/fixtures/customScenario";
import { callCaregiver, callPanel, hasLlm, llmModel } from "./llm";

/**
 * Handlers HTTP con Request/Response estándar: los usan el server local (Hono) y los route handlers de Next
 * (monorepo, /api/harness/*). La credencial del modelo nunca sale del servidor.
 */

export const API_BASE = "/api/harness";

function maxTurns(): number {
  const n = Number(process.env.MAX_TURNS);
  return Number.isInteger(n) && n > 0 ? n : 10;
}

const PanelBodySchema = z.object({
  engine: z.enum(["panel", "baseline"]),
  state: CaseStateSchema,
  roles: RoleTogglesSchema.default(ALL_ROLES_ON),
  retryErrors: z.array(z.string()).default([]),
  readout: z.boolean().default(false),
  certaintyTarget: z.number().min(0).max(1).optional(),
  turnsLeft: z.number().int().positive().optional(),
  previousDifferential: z.array(z.object({ label: z.string(), p: z.number() })).max(5).optional(),
});

const CaregiverBodySchema = z.object({
  scenario_id: z.string().min(1),
  question: QuestionSchema,
  state: CaseStateSchema,
  scenario: ScenarioSchema.optional(),
});

const NO_KEY =
  "Modo LLM no disponible: configurá AI_GATEWAY_API_KEY (o el OIDC de Vercel) o LLM_PROVIDER=claude-cli en el servidor.";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

function badRequest(error: z.ZodError): Response {
  return json(
    { error: "Pedido inválido", issues: error.issues.map((i) => `${i.path.join(".") || "(raíz)"}: ${i.message}`) },
    400,
  );
}

export function handleHealth(): Response {
  return json({ llm: hasLlm(), model: llmModel(), maxTurns: maxTurns() });
}

export async function handlePanel(request: Request): Promise<Response> {
  const parsed = PanelBodySchema.safeParse(await readJson(request));
  if (!parsed.success) return badRequest(parsed.error);
  if (!hasLlm()) return json({ error: NO_KEY }, 503);
  const req = parsed.data;
  const t0 = performance.now();
  try {
    const res = await callPanel(req);
    console.log(
      `[harness] panel engine=${req.engine} turn=${req.state.turn + 1} retry=${req.retryErrors.length > 0} ok ${Math.round(performance.now() - t0)}ms`,
    );
    return json(res);
  } catch (e) {
    console.warn(`[harness] panel engine=${req.engine} turn=${req.state.turn + 1} error: ${errorMessage(e)}`);
    return json({ error: errorMessage(e) }, 502);
  }
}

export async function handleCaregiver(request: Request): Promise<Response> {
  const parsed = CaregiverBodySchema.safeParse(await readJson(request));
  if (!parsed.success) return badRequest(parsed.error);
  if (!hasLlm()) return json({ error: NO_KEY }, 503);
  const req = parsed.data;
  try {
    const res = await callCaregiver(req);
    console.log(`[harness] caregiver scenario=${req.scenario_id} q=${req.question.question_id} ok`);
    return json(res);
  } catch (e) {
    console.warn(`[harness] caregiver scenario=${req.scenario_id} error: ${errorMessage(e)}`);
    return json({ error: errorMessage(e) }, 502);
  }
}
