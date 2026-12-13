import type { PatientBase } from "@upa/contracts";
import type { CounterfactualEvaluation, DecisionGraph, GraphStatus } from "@upa/triage-core";

/**
 * Estilo por estado, deutan-safe: NUNCA rojo vs verde. Cada estado = color (azul/índigo, ámbar/naranja,
 * violeta/magenta, cian, gris pizarra) + ícono distinto + etiqueta de texto + patrón de trazo.
 */
export interface StatusMeta {
  readonly label: string;
  readonly short: string;
  readonly icon: string;
  readonly fill: string;
  readonly stroke: string;
  readonly text: string;
  readonly dash: string | undefined;
  readonly strokeWidth: number;
  readonly dim: boolean;
  readonly strike: boolean;
}

export const STATUS_META: Readonly<Record<GraphStatus, StatusMeta>> = {
  decisive: { label: "Decisivo (próxima pregunta)", short: "Decisivo", icon: "◎", fill: "#eef2ff", stroke: "#4338ca", text: "#1e1b4b", dash: undefined, strokeWidth: 2.5, dim: false, strike: false },
  conditional: { label: "Condicional", short: "Condicional", icon: "◐", fill: "#f5f3ff", stroke: "#7c3aed", text: "#2e1065", dash: "6 3", strokeWidth: 2, dim: false, strike: false },
  required_missing: { label: "Obligatorio pendiente", short: "Obligatorio", icon: "!", fill: "#f0f9ff", stroke: "#0369a1", text: "#0c4a6e", dash: "2 2", strokeWidth: 2, dim: false, strike: false },
  pending_confirmation: { label: "Por confirmar", short: "Confirmar", icon: "?", fill: "#fdf4ff", stroke: "#a21caf", text: "#4a044e", dash: "4 2", strokeWidth: 2.5, dim: false, strike: false },
  pruned: { label: "Podado (descartado)", short: "Podado", icon: "✕", fill: "#f8fafc", stroke: "#94a3b8", text: "#64748b", dash: "3 3", strokeWidth: 1.25, dim: true, strike: true },
  not_asked: { label: "No interrogado", short: "No interrogado", icon: "○", fill: "#f1f5f9", stroke: "#64748b", text: "#475569", dash: "1 3", strokeWidth: 1.25, dim: true, strike: false },
  evaluated_clear: { label: "Evaluado OK", short: "Evaluado OK", icon: "✓", fill: "#ecfeff", stroke: "#0e7490", text: "#164e63", dash: undefined, strokeWidth: 1.5, dim: false, strike: false },
  triggered: { label: "Alerta disparada", short: "Alerta", icon: "⚠", fill: "#fff7ed", stroke: "#c2410c", text: "#431407", dash: undefined, strokeWidth: 3, dim: false, strike: false },
  open: { label: "Abierto (recabando)", short: "Abierto", icon: "…", fill: "#ffffff", stroke: "#334155", text: "#0f172a", dash: "5 3", strokeWidth: 1.5, dim: false, strike: false },
};

/** Orden de la leyenda (los 6 pedidos primero). */
export const LEGEND_ORDER: readonly GraphStatus[] = ["decisive", "conditional", "pruned", "not_asked", "evaluated_clear", "triggered", "required_missing", "pending_confirmation", "open"];

export const RULE_SHORT: Readonly<Record<string, string>> = {
  SEIZURE_ACTIVE_OR_RECENT: "Convulsión",
  RESP_CYANOSIS: "Cianosis",
  RESP_BRADYPNEA_OR_APNEA: "Bradipnea / apnea",
  NEURO_LETHARGY_OR_FEEDING_REFUSAL: "Letargia / no come",
  FEVER_NEONATAL: "Fiebre < 3 meses",
  RESP_RETRACTIONS: "Tiraje intercostal",
  RESP_GRUNTING: "Quejido",
  RESP_NASAL_FLARING: "Aleteo nasal",
  RESP_TACHYPNEA_UNDER_12M: "Taquipnea < 12 m",
  RESP_TACHYPNEA_12_TO_60M: "Taquipnea 12–59 m",
  RESP_TACHYPNEA_FROM_60M: "Taquipnea ≥ 5 años",
  CIRC_PALE_MOTTLED: "Pálido / marmolado",
  APPEARANCE_ABNORMAL: "Apariencia alterada",
  DEHYDRATION_SEVERE: "Deshidratación severa",
  RASH_NONBLANCHING: "Manchas que no se borran",
};

export type GNodeKind = "root" | "slot" | "rule" | "verdict";

export interface GNode {
  readonly id: string;
  readonly kind: GNodeKind;
  readonly label: string;
  readonly sublabel: string;
  readonly status: GraphStatus;
  readonly detail: string | null;
  readonly isNext: boolean;
  /** Índice dentro de su columna (layout SVG). */
  readonly row: number;
}

export interface GEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly status: GraphStatus;
}

export interface GraphModel {
  readonly nodes: readonly GNode[];
  readonly edges: readonly GEdge[];
  readonly columns: Readonly<Record<GNodeKind, number>>;
  readonly counts: { readonly pruned: number; readonly active: number; readonly resolved: number; readonly notAsked: number; readonly triggered: number };
}

function fmtValue(v: unknown, unit: string | null): string {
  if (typeof v === "boolean") return v ? "Sí" : "No";
  if (typeof v === "number") return String(v).replace(".", ",") + (unit ? " " + unit : "");
  return String(v);
}

const VERDICT_LABEL: Record<string, string> = {
  B_URGENT: "Urgencia (B_URGENT)",
  C_READY_FOR_DX: "Listo p/ diagnóstico (C)",
  A_GUIDANCE: "Orientación (A)",
  AWAITING_CONFIRMATION: "Esperando confirmación",
  COLLECTING_FACTS: "Recabando datos",
};

/**
 * Modelo ÚNICO que consumen los dos renderers (SVG y React Flow): misma lista de nodos, aristas y estados.
 * Suma la raíz «Base + Consulta» al decisionGraph del motor (slots → reglas → veredicto).
 */
export function buildGraphModel(graph: DecisionGraph, evaluation: CounterfactualEvaluation, base: PatientBase | null, nextSlot: string | null, units: ReadonlyMap<string, string | null>): GraphModel {
  const nodes: GNode[] = [];
  const edges: GEdge[] = [];
  const rows: Record<GNodeKind, number> = { root: 0, slot: 0, rule: 0, verdict: 0 };
  const cf = new Map(evaluation.counterfactuals.map((c) => [c.slot, c]));
  const prunedRules = new Set<string>();

  nodes.push({
    id: "root",
    kind: "root",
    label: "Base + Consulta",
    sublabel: base ? base.ageMonths + " m · " + String(base.weightKg).replace(".", ",") + " kg" : "sin perfil",
    status: "evaluated_clear",
    detail: "Raíz: perfil base sellado + hechos del relato y de las respuestas, consolidados por recencia.",
    isNext: false,
    row: rows.root++,
  });

  for (const n of graph.nodes) {
    if (n.kind === "slot") {
      const c = n.slot ? cf.get(n.slot) : undefined;
      const sub = n.value !== null ? fmtValue(n.value, units.get(n.slot ?? "") ?? null) : n.slot === nextSlot ? "→ próxima pregunta" : STATUS_META[n.status].short;
      nodes.push({ id: n.id, kind: "slot", label: n.label, sublabel: sub, status: n.status, detail: n.detail ?? c?.explanation ?? null, isNext: n.slot === nextSlot, row: rows.slot++ });
      edges.push({ id: "root->" + n.id, from: "root", to: n.id, status: n.value !== null ? (n.status === "triggered" ? "triggered" : "evaluated_clear") : n.status });
    } else if (n.kind === "rule") {
      // Una regla evaluada que NO se cumple está descartada: se muestra como rama podada (no como "Evaluado OK").
      const ruledOut = n.status === "evaluated_clear" || n.status === "pruned";
      if (ruledOut) prunedRules.add(n.id);
      nodes.push({
        id: n.id,
        kind: "rule",
        label: RULE_SHORT[n.label] ?? n.label,
        sublabel: n.label,
        status: ruledOut ? "pruned" : n.status,
        detail: ruledOut ? "Descartada con los datos del caso. " + (n.detail ?? "") : n.detail,
        isNext: false,
        row: rows.rule++,
      });
    } else {
      nodes.push({ id: n.id, kind: "verdict", label: VERDICT_LABEL[n.label] ?? n.label, sublabel: STATUS_META[n.status].short, status: n.status, detail: "decisionHash " + (n.detail ?? "").slice(0, 16) + "…", isNext: false, row: rows.verdict++ });
    }
  }
  for (const e of graph.edges) edges.push({ id: e.id, from: e.from, to: e.to, status: prunedRules.has(e.to) || prunedRules.has(e.from) ? "pruned" : e.status });

  let pruned = 0, active = 0, resolved = 0, notAsked = 0, triggered = 0;
  for (const n of nodes) {
    if (n.kind === "root") continue;
    if (n.status === "pruned") pruned++;
    else if (n.status === "not_asked") notAsked++;
    else if (n.status === "evaluated_clear") resolved++;
    else if (n.status === "triggered") { resolved++; triggered++; }
    else active++;
  }
  return { nodes, edges, columns: { ...rows }, counts: { pruned, active, resolved, notAsked, triggered } };
}
