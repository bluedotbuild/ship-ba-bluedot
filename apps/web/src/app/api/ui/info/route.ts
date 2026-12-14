import { rateLimitResponse } from "@/lib/triage/rate-limit";
import { handleInfo } from "@upa/ui-generativa/server";

export const dynamic = "force-dynamic";


export function GET(req: Request) {
  const limited = rateLimitResponse(req);
  if (limited) return limited;
  return handleInfo();
}
