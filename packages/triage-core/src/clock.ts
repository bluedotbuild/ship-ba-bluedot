type Perf = { now(): number };

const perf = (globalThis as { performance?: Perf }).performance;

/** Reloj monotónico de alta resolución en Node y browser (cae a Date.now si no hay performance). */
export function nowMs(): number {
  return perf ? perf.now() : Date.now();
}

export function roundMs(ms: number): number {
  return Math.round(ms * 1000) / 1000;
}
