import { handleCaregiver } from "@upa/harness/server";

// Cuidador simulado (solo pruebas): responde según los hechos ocultos de la viñeta, que nunca llegan al navegador.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export function POST(req: Request) {
  return handleCaregiver(req);
}
