import { handleJson } from "@/lib/triage/http";
import { getTriageService } from "@/lib/triage/orchestrator";
import { SignRequestSchema } from "@/lib/triage/schemas";

// Node: WebCrypto + AI SDK. Sin caché: cada turno es único.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** POST /api/sign — firma del pediatra atada a (headHash, revision, proposalHash); cualquier alteración → 409. */
export function POST(req: Request) {
  return handleJson(req, SignRequestSchema, (body, r) => getTriageService().sign(body, r.headers.get("authorization")));
}
