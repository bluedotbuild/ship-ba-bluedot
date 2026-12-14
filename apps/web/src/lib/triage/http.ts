import type { z } from "zod";
import { TriageHttpError } from "./errors";
import { MAX_BODY_BYTES } from "./schemas";
import { byokFromRequest, safeErrorMessage, withByok } from "./byok";
import { rateLimitResponse } from "./rate-limit";

const NO_STORE = { "cache-control": "no-store" } as const;

function errorResponse(status: number, code: string, message: string, detail?: unknown): Response {
  return Response.json({ error: { code, message, ...(detail !== undefined ? { detail } : {}) } }, { status, headers: NO_STORE });
}

/** Body JSON acotado en bytes (antes y después de leerlo: content-length puede faltar o mentir). */
async function readJson(req: Request): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new TriageHttpError(413, "payload_too_large", "El cuerpo supera " + MAX_BODY_BYTES + " bytes.");
  }
  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    throw new TriageHttpError(413, "payload_too_large", "El cuerpo supera " + MAX_BODY_BYTES + " bytes.");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new TriageHttpError(400, "invalid_request", "El cuerpo no es JSON válido.");
  }
}

/** Adaptador de ruta: JSON acotado → Zod → handler; errores de dominio con status explícito y sin stack traces. */
export async function handleJson<S extends z.ZodType>(
  req: Request,
  schema: S,
  handler: (body: z.output<S>, req: Request) => Promise<unknown>,
): Promise<Response> {
  const limited = rateLimitResponse(req);
  if (limited) return limited;
  // BYOK: la key del visitante vive solo durante este pedido; nunca se guarda ni se loguea.
  return withByok(byokFromRequest(req), () => handleJsonInner(req, schema, handler));
}

async function handleJsonInner<S extends z.ZodType>(
  req: Request,
  schema: S,
  handler: (body: z.output<S>, req: Request) => Promise<unknown>,
): Promise<Response> {
  try {
    const parsed = schema.safeParse(await readJson(req));
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.map(String).join("."), message: i.message }));
      return errorResponse(400, "invalid_request", "Request inválido.", { issues });
    }
    return Response.json(await handler(parsed.data, req), { status: 200, headers: NO_STORE });
  } catch (e) {
    if (e instanceof TriageHttpError) return errorResponse(e.status, e.code, e.message, e.detail);
    console.error("[triage-api] error inesperado", safeErrorMessage(e));
    return errorResponse(500, "internal", "Error interno.");
  }
}
