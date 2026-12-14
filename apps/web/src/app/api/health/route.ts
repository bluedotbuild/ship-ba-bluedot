import { rateLimitResponse } from "@/lib/triage/rate-limit";
import { CONTRACT_VERSION, HealthResponseSchema } from "@upa/contracts";

export const dynamic = "force-dynamic";


export function GET(req: Request) {
  const limited = rateLimitResponse(req);
  if (limited) return limited;
  const body = HealthResponseSchema.parse({
    ok: true,
    service: "upa-ship-ba",
    contractVersion: CONTRACT_VERSION,
    timestamp: new Date().toISOString(),
  });
  return Response.json(body);
}
