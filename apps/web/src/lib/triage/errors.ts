/** Error de dominio con status HTTP explícito. Las rutas lo traducen a JSON sin filtrar stack traces. */
export type TriageErrorCode =
  | "invalid_request"
  | "payload_too_large"
  | "unknown_case"
  | "stale_revision"
  | "audit_chain_invalid"
  | "audit_not_anchored"
  | "case_not_ready"
  | "proposal_mismatch"
  | "invalid_selection"
  | "unauthorized"
  | "engine_rejected";

export class TriageHttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 409 | 413 | 422,
    readonly code: TriageErrorCode,
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = "TriageHttpError";
  }
}
