import { AsyncLocalStorage } from "node:async_hooks";
import { createGateway, type LanguageModel } from "ai";
import { createAnthropic } from "@ai-sdk/anthropic";

/**
 * BYOK (traé tu propia key). La demo archivada tiene el LLM del proyecto apagado. Si el visitante pega su propia key
 * de Vercel AI Gateway o de Anthropic, viaja SOLO en el header `x-upa-llm-key` de cada pedido. El servidor la usa
 * durante ese pedido (AsyncLocalStorage), nunca la guarda ni la loguea, y solo la manda al proveedor elegido.
 */

export const BYOK_HEADER = "x-upa-llm-key";

export interface ByokKey {
  readonly provider: "gateway" | "anthropic";
  readonly key: string;
}

const store = new AsyncLocalStorage<ByokKey | null>();

/** Acepta keys imprimibles de 16 a 512 caracteres, sin espacios. Devuelve null si no hay o si el formato no sirve. */
export function parseByokKey(raw: string | null | undefined): ByokKey | null {
  const key = raw?.trim() ?? "";
  if (!/^[\x21-\x7e]{16,512}$/.test(key)) return null;
  return { provider: key.startsWith("sk-ant-") ? "anthropic" : "gateway", key };
}

export function byokFromRequest(req: Request): ByokKey | null {
  return parseByokKey(req.headers.get(BYOK_HEADER));
}

/** Corre `fn` con la key del visitante (o null) visible para las llamadas al LLM de este pedido. */
export function withByok<T>(byok: ByokKey | null, fn: () => T): T {
  return store.run(byok, fn);
}

export function currentByok(): ByokKey | null {
  return store.getStore() ?? null;
}

/** Modelo para una llamada: con BYOK, el proveedor de la key del visitante; si no, el id por defecto (Gateway del proyecto). */
export function llmModelFor(defaultModelId: string): LanguageModel {
  const byok = currentByok();
  if (!byok) return defaultModelId;
  if (byok.provider === "anthropic") {
    // Gateway usa "anthropic/claude-opus-5.5"; la API de Anthropic usa "claude-opus-5-5".
    const id = defaultModelId.replace(/^anthropic\//, "").replace(/(\d)\.(\d)/g, "$1-$2");
    return createAnthropic({ apiKey: byok.key })(id);
  }
  return createGateway({ apiKey: byok.key })(defaultModelId);
}

const KEY_PATTERNS = [/sk-ant-[A-Za-z0-9_\-]{8,}/g, /\bsk-[A-Za-z0-9_\-]{16,}/g, /\bvck_[A-Za-z0-9_\-]{8,}/g];

/** Saca del texto cualquier key: la del pedido actual y patrones conocidos de keys. */
export function redactSecrets(text: string, extra?: string | null): string {
  let out = text;
  const keys = [extra, currentByok()?.key].filter((k): k is string => !!k && k.length >= 8);
  for (const k of keys) out = out.split(k).join("[key oculta]");
  for (const re of KEY_PATTERNS) out = out.replace(re, "[key oculta]");
  return out;
}

/** Mensaje seguro para logs: nunca incluye la key del visitante. */
export function safeErrorMessage(e: unknown): string {
  const base = e instanceof Error ? e.name + ": " + e.message : String(e);
  return redactSecrets(base);
}
