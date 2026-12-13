import { z } from "zod";

/** Versión del contrato. Cambia solo por PR con OK de Fede y Miguel. */
export const CONTRACT_VERSION = "2026-12-13.1" as const;

/** Fecha-hora ISO 8601 con zona (ej. 2026-12-13T03:00:00-03:00 o ...Z). */
export const IsoSchema = z.iso.datetime({ offset: true });
export type ISO = z.infer<typeof IsoSchema>;

/** Nunca vacío: ids, citas y textos que el motor o la UI muestran. */
export const NonEmpty = z.string().min(1);

export const Confidence = z.number().min(0).max(1);

export const PROVIDER_KINDS = ["frontier", "local-slm", "deterministic"] as const;
export const ProviderKindSchema = z.enum(PROVIDER_KINDS);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;

/** Modo de ejecución elegido en la UI: nube (frontier) o local (WebLLM / reglas). */
export const PROVIDER_MODES = ["cloud", "local"] as const;
export const ProviderModeSchema = z.enum(PROVIDER_MODES);
export type ProviderMode = z.infer<typeof ProviderModeSchema>;
