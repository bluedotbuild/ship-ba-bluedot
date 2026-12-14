import { handleJson } from "@/lib/triage/http";
import { PipelineRunRequestSchema } from "@/lib/pipeline/events";
import { runPipeline } from "@/lib/pipeline/server";

// Pipeline conectado Graph → Jev → LLM. Stateless: re-ejecuta el caso base + eventos en el servidor.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function POST(req: Request) {
  return handleJson(req, PipelineRunRequestSchema, (body) => runPipeline(body.patientBase, body.events, { consultationId: body.consultationId, startedAt: body.startedAt }));
}
