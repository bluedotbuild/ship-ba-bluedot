/**
 * BYOK en el navegador. La key del visitante vive solo en sessionStorage (se borra al cerrar la pestaña) y viaja
 * únicamente en el header `x-upa-llm-key` hacia /api de este mismo sitio. Nunca va en la URL ni en el body.
 */
export const BYOK_HEADER = "x-upa-llm-key";
const STORAGE_KEY = "upa.byok.key";
const EVENT = "upa-byok-change";

export function getByokKey(): string | null {
  try {
    const k = sessionStorage.getItem(STORAGE_KEY)?.trim();
    return k ? k : null;
  } catch {
    return null;
  }
}

export function setByokKey(key: string | null): void {
  try {
    if (key && key.trim()) sessionStorage.setItem(STORAGE_KEY, key.trim());
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* sessionStorage bloqueado: sin key, modo simulado */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function onByokChange(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}

/** Proveedor inferido por el prefijo, solo para mostrarlo. */
export function byokProviderLabel(key: string): string {
  return key.startsWith("sk-ant-") ? "Anthropic" : "AI Gateway";
}

let installed = false;

/** Agrega el header BYOK a los fetch del mismo origen hacia /api. Idempotente. */
export function installByokFetch(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const key = getByokKey();
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
      if (key && url.origin === window.location.origin && url.pathname.startsWith("/api/")) {
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        headers.set(BYOK_HEADER, key);
        return original(input, { ...init, headers });
      }
    } catch {
      /* ante cualquier problema, pedido normal sin key */
    }
    return original(input, init);
  };
}

// Se instala al cargar el módulo en el navegador, antes de cualquier efecto, para que el primer pedido ya lleve la key.
if (typeof window !== "undefined") installByokFetch();
