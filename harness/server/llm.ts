import { gateway } from "@ai-sdk/gateway";
import { generateText, NoObjectGeneratedError, Output, type LanguageModelUsage } from "ai";
import type { z } from "zod";
import { BaselineOutputSchema, CaregiverReplySchema, PanelOutputSchema } from "../src/core/schemas";
import type { Answer, CaregiverReply, Question, TokenUsage } from "../src/core/types";
import { getScenario } from "../src/fixtures/scenarios";
import { isRedFlagId } from "../src/safety/redFlags";
import { baselineToPanel } from "../src/engine/baseline";
import {
  buildBaselineUserMessage,
  buildCaregiverUserMessage,
  buildPanelSystemPrompt,
  buildPanelUserMessage,
} from "../src/engine/prompt";
import type { CaregiverRequest, CaregiverResponse, PanelRequest, PanelResponse } from "../src/engine/types";
import type { claudeCliStructured as ClaudeCliStructured } from "./claudeCli";
import { BASELINE_SYSTEM, CAREGIVER_SYSTEM, PANEL_SYSTEM } from "../src/engine/promptTexts.generated";

/** Solo servidor / scripts. La clave nunca sale de este proceso. */

const PROMPTS: Record<string, string> = {
  "panel.system.md": PANEL_SYSTEM,
  "baseline.system.md": BASELINE_SYSTEM,
  "caregiver.system.md": CAREGIVER_SYSTEM,
};

export function loadEnv(): void {
  try {
    process.loadEnvFile();
  } catch {
    // Sin .env: se usan las variables del entorno (o el modo mock).
  }
}

export type LlmProvider = "gateway" | "claude-cli" | "none";

export function claudeCliModel(): string {
  return process.env.CLAUDE_CLI_MODEL?.trim() || "sonnet";
}

/**
 * El proveedor del CLI local se carga recién al usarlo, con un import que el bundler de Next ignora:
 * en Vercel nunca se usa y así no arrastra child_process ni el rastreo de todo el proyecto.
 */
async function loadClaudeCli(): Promise<typeof ClaudeCliStructured> {
  const mod = (await import(/* turbopackIgnore: true */ /* webpackIgnore: true */ "./claudeCli")) as typeof import("./claudeCli");
  return mod.claudeCliStructured;
}

/** Modelo del AI Gateway por defecto (el mismo id ya validado en el monorepo). Se cambia con LLM_MODEL. */
export const DEFAULT_GATEWAY_MODEL = "anthropic/claude-opus-5.5";

/**
 * Credencial de AI Gateway: AI_GATEWAY_API_KEY, o el OIDC de Vercel (en un deployment llega por request,
 * así que alcanza con VERCEL=1; en local, `vercel env pull`).
 */
export function hasGatewayAuth(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.AI_GATEWAY_API_KEY?.trim() || env.VERCEL_OIDC_TOKEN?.trim() || env.VERCEL === "1");
}

/** LLM_PROVIDER=claude-cli usa el CLI local (tu suscripción); si no, AI Gateway (clave u OIDC); si no, mock. */
export function llmProvider(env: Record<string, string | undefined> = process.env): LlmProvider {
  // Demo archivada (Ship BA 2026): LLM apagado por defecto (solo se reactiva con LLM_DISABLED=0).
  // Con "none", /harness usa su motor Mock, igual que cuando no hay modelo disponible.
  if (env.LLM_DISABLED?.trim() !== "0") return "none";
  if (env.LLM_PROVIDER?.trim() === "claude-cli") return "claude-cli";
  return hasGatewayAuth(env) ? "gateway" : "none";
}

export function hasLlm(): boolean {
  return llmProvider() !== "none";
}

export function llmModel(): string | null {
  const provider = llmProvider();
  if (provider === "claude-cli") return `claude-cli:${claudeCliModel()}`;
  if (provider === "none") return null;
  return process.env.LLM_MODEL?.trim() || DEFAULT_GATEWAY_MODEL;
}

function requireModel(): string {
  if (!hasLlm()) throw new Error("Falta AI_GATEWAY_API_KEY (u OIDC de Vercel) o LLM_PROVIDER=claude-cli: el modo LLM no está disponible.");
  return llmModel() ?? DEFAULT_GATEWAY_MODEL;
}

function readPrompt(name: string): string {
  const text = PROMPTS[name];
  if (text === undefined) throw new Error(`Prompt desconocido: ${name}`);
  return text;
}

function toUsage(u: LanguageModelUsage | undefined): TokenUsage | undefined {
  if (!u) return undefined;
  return { inputTokens: u.inputTokens, outputTokens: u.outputTokens, totalTokens: u.totalTokens };
}

type Structured<T> = { output: T; usage?: TokenUsage } | { raw: unknown; usage?: TokenUsage };

/**
 * Llama al modelo con salida estructurada. Si el SDK rechaza el objeto (no valida contra el esquema)
 * pero el texto es JSON, lo devolvemos crudo para que el validador del loop explique el error y reintente.
 */
async function generateStructured<S extends z.ZodType>(
  schema: S,
  system: string,
  prompt: string,
): Promise<Structured<z.infer<S>>> {
  const model = requireModel();
  if (llmProvider() === "claude-cli") return (await loadClaudeCli())(schema, system, prompt);
  try {
    const result = await generateText({ model: gateway(model), system, prompt, output: Output.object({ schema }) });
    return { output: result.output as z.infer<S>, usage: toUsage(result.usage) };
  } catch (e) {
    if (NoObjectGeneratedError.isInstance(e) && e.text) {
      try {
        return { raw: JSON.parse(e.text) as unknown, usage: toUsage(e.usage) };
      } catch {
        // texto no JSON: seguimos con el error original
      }
    }
    throw e;
  }
}

export async function callPanel(req: PanelRequest): Promise<PanelResponse> {
  const model = requireModel();
  if (req.engine === "baseline") {
    const r = await generateStructured(
      BaselineOutputSchema,
      readPrompt("baseline.system.md"),
      buildBaselineUserMessage(req.state, req.retryErrors),
    );
    if ("output" in r) return { output: baselineToPanel(r.output), usage: r.usage, model };
    const loose = BaselineOutputSchema.safeParse(r.raw);
    return { output: loose.success ? baselineToPanel(loose.data) : r.raw, usage: r.usage, model };
  }
  const r = await generateStructured(
    PanelOutputSchema,
    buildPanelSystemPrompt(readPrompt("panel.system.md"), req.roles),
    buildPanelUserMessage(req.state, req.retryErrors, req.readout ?? false, {
      certaintyTarget: req.certaintyTarget,
      turnsLeft: req.turnsLeft,
      previousDifferential: req.previousDifferential,
    }),
  );
  return { output: "output" in r ? r.output : r.raw, usage: r.usage, model };
}

function unsureAnswer(question: Question): Answer {
  return { question_id: question.question_id, unsure: true, answered_at: new Date().toISOString() };
}

/** Convierte la respuesta del cuidador simulado en Answer; código fuera de las opciones ⇒ "no sé". */
export function replyToAnswer(question: Question, reply: CaregiverReply): Answer {
  if (reply.unsure) return unsureAnswer(question);
  const answered_at = new Date().toISOString();
  const text = reply.text?.trim() || undefined;
  if (question.answer_type === "multi_choice") {
    const valid = new Set(question.options.map((o) => o.code));
    const codes = [...new Set((reply.codes ?? (reply.code ? [reply.code] : [])).filter((c) => valid.has(c)))];
    return { question_id: question.question_id, codes, ...(text ? { text } : {}), answered_at };
  }
  if (question.answer_type === "single_choice" || question.options.length > 0) {
    const ok = reply.code !== undefined && question.options.some((o) => o.code === reply.code);
    return ok ? { question_id: question.question_id, code: reply.code, text, answered_at } : unsureAnswer(question);
  }
  if (question.answer_type === "number") {
    return reply.value !== undefined && Number.isFinite(reply.value)
      ? { question_id: question.question_id, value: reply.value, answered_at }
      : unsureAnswer(question);
  }
  return text ? { question_id: question.question_id, text, answered_at } : unsureAnswer(question);
}

export async function callCaregiver(req: CaregiverRequest): Promise<CaregiverResponse> {
  const scenario = req.scenario ?? getScenario(req.scenario_id);
  if (!scenario) throw new Error(`Escenario desconocido: ${req.scenario_id}`);
  const q = req.question;

  // El chequeo de banderas rojas usa las respuestas guionadas del escenario (determinístico, sin LLM).
  const rf = scenario.hidden_facts.red_flags[q.question_id];
  if (isRedFlagId(q.question_id) && rf !== undefined) {
    return { answer: { question_id: q.question_id, code: rf, answered_at: new Date().toISOString() } };
  }

  const r = await generateStructured(
    CaregiverReplySchema,
    readPrompt("caregiver.system.md"),
    buildCaregiverUserMessage(q, scenario, req.state),
  );
  const parsed = "output" in r ? { success: true as const, data: r.output } : CaregiverReplySchema.safeParse(r.raw);
  return { answer: parsed.success ? replyToAnswer(q, parsed.data) : unsureAnswer(q), usage: r.usage };
}
