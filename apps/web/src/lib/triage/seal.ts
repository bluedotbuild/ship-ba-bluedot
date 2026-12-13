/**
 * Sellos HMAC-SHA256 del servidor (WebCrypto). La cadena traceHash prueba integridad interna, pero sin secreto
 * cualquiera puede fabricar una cadena entera nueva y coherente. El sello ancla "este head lo emitió este servidor":
 * así el modo stateless (el cliente reenvía auditTrail tras un cold start) no acepta cadenas forjadas.
 */
const encoder = new TextEncoder();

export type SealMode = "configured" | "development" | "ephemeral";

export interface Sealer {
  readonly mode: SealMode;
  seal(purpose: string, parts: readonly (string | number)[]): Promise<string>;
  verify(purpose: string, parts: readonly (string | number)[], seal: string): Promise<boolean>;
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Comparación en tiempo constante (sobre strings hex de igual largo). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function createSealer(secret: string, mode: SealMode): Sealer {
  if (secret.length < 16) throw new Error("El secreto de sellado debe tener al menos 16 caracteres");
  const keyPromise = crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sign = async (purpose: string, parts: readonly (string | number)[]) => {
    // JSON.stringify de un array: separación inequívoca de campos (sin ambigüedad tipo "a|b" + "c").
    const message = JSON.stringify(["upa-seal-v1", purpose, ...parts]);
    return toHex(await crypto.subtle.sign("HMAC", await keyPromise, encoder.encode(message)));
  };
  return {
    mode,
    seal: sign,
    async verify(purpose, parts, seal) {
      if (typeof seal !== "string" || !/^[0-9a-f]{64}$/.test(seal)) return false;
      return timingSafeEqual(await sign(purpose, parts), seal);
    },
  };
}

function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * UPA_AUDIT_SECRET (Vercel) → "configured". Sin secreto: en desarrollo/test un secreto fijo y público ("development");
 * en producción uno aleatorio por instancia ("ephemeral"), seguro pero sin re-hidratación entre instancias.
 */
export function sealerFromEnv(env: Record<string, string | undefined> = process.env): Sealer {
  const secret = env.UPA_AUDIT_SECRET?.trim();
  if (secret) return createSealer(secret, "configured");
  if (env.NODE_ENV !== "production") return createSealer("upa-development-only-audit-seal", "development");
  return createSealer(randomSecret(), "ephemeral");
}
