/**
 * @upa/triage-core — motor determinístico de triage pediátrico de Upa (Ship BA 2026).
 * 100 % isomórfico: sin crypto/fs de Node ni APIs exclusivas del server.
 */
export { sha256Hex, utf8Encode } from "./sha256";
export { canonicalJson } from "./canonical";
export { nowMs } from "./clock";
