import type { RoleToggles } from "../core/types";
import { es } from "../i18n/es-AR";

export type RoleId = "hypothesis" | "chooser" | "destroyer" | "studies" | "challenger" | "stewardship" | "checklist";

export type RoleMeta = {
  id: RoleId;
  name: string;
  short: string;
  blurb: string;
  /** Color de acento (texto, borde, barras). */
  accent: string;
  /** Fondo suave. */
  tint: string;
  /** Clave en RoleToggles si el rol se puede apagar. */
  toggle: keyof RoleToggles | null;
  initial: string;
};

export const ROLES: readonly RoleMeta[] = [
  { id: "hypothesis", ...es.roles.hypothesis, accent: "#5b4fc4", tint: "#f0eefc", toggle: null, initial: "H" },
  { id: "chooser", ...es.roles.chooser, accent: "#0e7c86", tint: "#e6f4f5", toggle: null, initial: "S" },
  { id: "destroyer", ...es.roles.destroyer, accent: "#a8336b", tint: "#fbedf3", toggle: "destroyer", initial: "D" },
  { id: "studies", ...es.roles.studies, accent: "#3b5b9a", tint: "#ecf1f9", toggle: "studies", initial: "E" },
  { id: "challenger", ...es.roles.challenger, accent: "#c2412d", tint: "#fcefec", toggle: "challenger", initial: "A" },
  { id: "stewardship", ...es.roles.stewardship, accent: "#b7791f", tint: "#fbf3e4", toggle: "stewardship", initial: "C" },
  { id: "checklist", ...es.roles.checklist, accent: "#2f7d4f", tint: "#e9f5ee", toggle: "checklist", initial: "✓" },
];

export function roleMeta(id: RoleId): RoleMeta {
  const r = ROLES.find((x) => x.id === id);
  if (!r) throw new Error(`rol desconocido: ${id}`);
  return r;
}

export const TOGGLEABLE_ROLES = ROLES.filter((r): r is RoleMeta & { toggle: keyof RoleToggles } => r.toggle !== null);

/** Paleta categórica para las líneas del diferencial (distinta de los colores de rol). */
export const SERIES_COLORS = ["#2563eb", "#d9467a", "#0f9d76", "#e0861a", "#7c3aed", "#0891b2", "#a16207", "#be123c"];
