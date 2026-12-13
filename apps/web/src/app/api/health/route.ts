import { CONTRACT_VERSION, HealthResponseSchema } from "@upa/contracts";

export const dynamic = "force-dynamic";

export function GET() {
  const body = HealthResponseSchema.parse({
    ok: true,
    service: "upa-ship-ba",
    contractVersion: CONTRACT_VERSION,
    timestamp: new Date().toISOString(),
  });
  return Response.json(body);
}
