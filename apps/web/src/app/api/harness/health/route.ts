import { handleHealth } from "@upa/harness/server";

// Estado del harness (/harness): si hay modelo disponible (AI Gateway por OIDC en Vercel) y el máximo de turnos.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return handleHealth();
}
