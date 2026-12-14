/**
 * Rate limit por IP para las rutas /api. Ventana fija en memoria de cada instancia serverless: es una protección
 * simple contra abuso, no un límite global exacto (cada instancia cuenta por separado). Configurable con
 * API_RATE_LIMIT (pedidos por ventana, default 120) y API_RATE_WINDOW_MS (default 60000).
 */

interface Bucket { count: number; resetAt: number }
const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10000;

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  const ip = fwd?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "unknown";
  return ip.slice(0, 64);
}

export interface RateLimitResult { readonly ok: boolean; readonly limit: number; readonly remaining: number; readonly retryAfterSec: number }

export function checkRateLimit(ip: string, now = Date.now(), env: Record<string, string | undefined> = process.env): RateLimitResult {
  const limit = Math.max(1, Number(env.API_RATE_LIMIT) || 120);
  const windowMs = Math.max(1000, Number(env.API_RATE_WINDOW_MS) || 60000);
  let b = buckets.get(ip);
  if (!b || b.resetAt <= now) {
    if (buckets.size >= MAX_BUCKETS) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    if (buckets.size >= MAX_BUCKETS) buckets.clear();
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(ip, b);
  }
  b.count++;
  return { ok: b.count <= limit, limit, remaining: Math.max(0, limit - b.count), retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
}

export function resetRateLimitForTests() { buckets.clear(); }

/** Respuesta 429 si la IP superó el límite; null si puede seguir. */
export function rateLimitResponse(req: Request): Response | null {
  const r = checkRateLimit(clientIp(req));
  if (r.ok) return null;
  return Response.json(
    { error: { code: "rate_limited", message: "Demasiados pedidos desde esta IP. Probá de nuevo en " + r.retryAfterSec + " s." } },
    { status: 429, headers: { "cache-control": "no-store", "retry-after": String(r.retryAfterSec) } },
  );
}
