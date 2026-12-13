import { handleJson } from "@/lib/triage/http";
import { getTriageService } from "@/lib/triage/orchestrator";
import { ConsultRequestSchema } from "@/lib/triage/schemas";

// Node: WebCrypto + AI SDK. Sin caché: cada turno es único.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** POST /api/consult — un turno: extractFacts → reduceTurn → planNextQuestion (+ grafo y cadena de auditoría). */
export function POST(req: Request) {
  return handleJson(req, ConsultRequestSchema, (body) => getTriageService().consult(body));
}
