import { rateLimitResponse } from "@/lib/triage/rate-limit";
import { handleCaregiver } from "@upa/harness/server";

// Cuidador simulado (solo pruebas): responde según los hechos ocultos de la viñeta, que nunca llegan al navegador.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;


export function POST(req: Request) {
  const limited = rateLimitResponse(req);
  if (limited) return limited;
  return handleCaregiver(req);
}
