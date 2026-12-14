import { rateLimitResponse } from "@/lib/triage/rate-limit";
import { handleChat } from "@upa/ui-generativa/server";

// Streaming de UI messages (AI SDK). Node: el motor usa APIs de Node.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Un turno con LLM real tarda ~5-10 s; con reintentos puede pasar los 30 s.
export const maxDuration = 60;


export function POST(req: Request) {
  const limited = rateLimitResponse(req);
  if (limited) return limited;
  return handleChat(req);
}
