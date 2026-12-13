import { handleJson } from "@/lib/triage/http";
import { getTriageService } from "@/lib/triage/orchestrator";
import { DiagnoseRequestSchema } from "@/lib/triage/schemas";

// Node: WebCrypto + AI SDK. Sin caché: cada turno es único.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** POST /api/diagnose — solo con cadena verificada y canProceedToDiagnosis === true; si no, 409. */
export function POST(req: Request) {
  return handleJson(req, DiagnoseRequestSchema, (body) => getTriageService().diagnose(body));
}
