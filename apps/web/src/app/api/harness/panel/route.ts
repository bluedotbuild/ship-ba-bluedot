import { rateLimitResponse } from "@/lib/triage/rate-limit";
import { handlePanel } from "@upa/harness/server";

// Un turno del panel de 7 roles (salida estructurada validada con Zod). El loop y los reintentos corren en el navegador.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Un turno con modelo real tarda ~10-30 s.
export const maxDuration = 60;


export function POST(req: Request) {
  const limited = rateLimitResponse(req);
  if (limited) return limited;
  return handlePanel(req);
}
