import { appendFileSync, writeFileSync, chmodSync } from "node:fs";
export const BASE = "https://shipba.bluedot.build/api/harness";
export async function postJson(path: string, body: unknown, timeoutMs = 120000): Promise<any> {
  if (process.env.LOCAL_HARNESS) {
    const h: any = await import("../harness/server/handlers");
    const req = new Request("http://local" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const res: Response = await (path === "/panel" ? h.handlePanel(req) : h.handleCaregiver(req));
    const data: any = await res.json().catch(() => null);
    if (!res.ok) throw new Error((data && data.error) || "HTTP " + res.status);
    return data;
  }
  const res = await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || "HTTP " + res.status);
  return data;
}
export function initOut(p: string) { writeFileSync(p, ""); chmodSync(p, 0o600); }
export function emit(p: string, o: unknown) { appendFileSync(p, JSON.stringify(o) + "\n"); }
export async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  const q = [...items];
  await Promise.all(Array.from({ length: n }, async () => { while (q.length) { const x = q.shift()!; await fn(x); } }));
}
