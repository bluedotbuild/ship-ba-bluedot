import { handleInfo } from "@upa/ui-generativa/server";

export const dynamic = "force-dynamic";

export function GET() {
  return handleInfo();
}
