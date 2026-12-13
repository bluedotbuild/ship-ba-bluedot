import type { z } from "zod";
import type {
  AnswerSchema,
  BaselineOutputSchema,
  CaregiverReplySchema,
  CaseStateSchema,
  ChildProfileLiteSchema,
  DispositionSchema,
  OptionSchema,
  PanelOutputSchema,
  QuestionSchema,
  RoleTogglesSchema,
} from "./schemas";

export type Option = z.infer<typeof OptionSchema>;
export type Question = z.infer<typeof QuestionSchema>;
export type Answer = z.infer<typeof AnswerSchema>;
export type ChildProfileLite = z.infer<typeof ChildProfileLiteSchema>;
export type CaseState = z.infer<typeof CaseStateSchema>;
export type PanelOutput = z.infer<typeof PanelOutputSchema>;
export type Disposition = z.infer<typeof DispositionSchema>;
export type RoleToggles = z.infer<typeof RoleTogglesSchema>;
export type BaselineOutput = z.infer<typeof BaselineOutputSchema>;
export type CaregiverReply = z.infer<typeof CaregiverReplySchema>;

export type EngineKind = "panel" | "baseline" | "mock";

export type TokenUsage = { inputTokens?: number; outputTokens?: number; totalTokens?: number };

export type EngineContext = {
  roles: RoleToggles;
  /** Errores del validador del intento anterior, para que el modelo los corrija. */
  retryErrors: string[];
  onUsage?: (usage: TokenUsage) => void;
  /**
   * Lectura final para el clínico tras una emergencia ya decidida (determinística o manual).
   * No hace preguntas ni cambia la decisión: solo devuelve diferencial y resumen.
   */
  readout?: boolean;
  /** Umbral de certeza (p de la hipótesis líder) para poder cerrar con "final". */
  certaintyTarget?: number;
  /** Turnos que quedan contando el actual (1 = último turno). */
  turnsLeft?: number;
  /** Diferencial aceptado en el turno anterior: el modelo lo actualiza en vez de rehacerlo. */
  previousDifferential?: { label: string; p: number }[];
};

export interface PanelEngine {
  readonly kind: EngineKind;
  next(state: CaseState, ctx?: EngineContext): Promise<PanelOutput>;
}

export const ALL_ROLES_ON: RoleToggles = {
  challenger: true,
  stewardship: true,
  checklist: true,
  destroyer: true,
  studies: true,
};

/** Umbral por defecto de certeza (probabilidad de la hipótesis líder) para permitir un cierre "final". */
export const DEFAULT_CERTAINTY_TARGET = 0.9;

/** Certeza medida = probabilidad de la hipótesis líder del diferencial (no la autoinformada). */
export function leaderProbability(output: PanelOutput): number {
  return output.hypothesis.differential.reduce((m, d) => Math.max(m, d.p), 0);
}
