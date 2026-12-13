import type { FactSlotId } from "@upa/contracts";
import { PEDIATRIC_PROTOCOL, type CounterfactualEvaluation } from "@upa/triage-core";
import { RULE_SHORT } from "./graph-model";

/**
 * Explicaciones didácticas de la demo guiada: qué ramas se podaron en este turno y por qué, y por qué el motor deja
 * de pedir información. Todo sale del grafo y de los contrafactuales de @upa/triage-core: el texto no decide nada.
 */

const slotMeta = (id: string) => PEDIATRIC_PROTOCOL.slots.find((s) => s.id === id);
export const slotLabel = (id: string) => slotMeta(id)?.label ?? id;
export const ruleLabel = (id: string) => RULE_SHORT[id] ?? id;
const ruleReason = (id: string) => PEDIATRIC_PROTOCOL.rules.find((r) => r.id === id)?.reason ?? "";

export function fmtFact(slot: string, v: unknown): string {
  if (typeof v === "boolean") return v ? "Sí" : "No";
  if (typeof v === "number") {
    const unit = slotMeta(slot)?.unit;
    return String(v).replace(".", ",") + (unit ? " " + unit : "");
  }
  return String(v);
}

export interface DiscardedRule {
  readonly ruleId: string;
  readonly label: string;
  /** "Edad = 8 meses · Temperatura = 38,5 °C" o la razón contrafactual. */
  readonly because: string;
}

export interface TurnExplanation {
  readonly discardedRules: readonly DiscardedRule[];
  readonly prunedSlots: readonly { readonly slot: FactSlotId; readonly label: string; readonly why: string }[];
  readonly activeRules: readonly { readonly ruleId: string; readonly label: string; readonly state: "decisive" | "conditional" }[];
  readonly newFacts: readonly string[];
  readonly totalDiscarded: number;
}

const DISCARDED = new Set(["evaluated_clear", "pruned"]);

function ruleNodes(e: CounterfactualEvaluation) {
  return e.decisionGraph.nodes.filter((n) => n.kind === "rule" && n.ruleId);
}

/** Hechos conocidos que alimentan una regla (aristas slot → regla del grafo con valor aceptado). */
function factsFeeding(e: CounterfactualEvaluation, ruleId: string): string[] {
  const slots = e.decisionGraph.edges.filter((x) => x.to === "rule:" + ruleId && x.from.startsWith("slot:")).map((x) => x.from.slice(5));
  return slots.flatMap((s) => {
    const node = e.decisionGraph.nodes.find((n) => n.id === "slot:" + s);
    return node && node.value !== null ? [slotLabel(s) + " = " + fmtFact(s, node.value)] : [];
  });
}

export function explainTurn(prev: CounterfactualEvaluation | null, cur: CounterfactualEvaluation): TurnExplanation {
  const before = new Map((prev ? ruleNodes(prev) : []).map((n) => [n.ruleId!, n.status]));
  const discarded: DiscardedRule[] = [];
  let total = 0;
  for (const n of ruleNodes(cur)) {
    if (!DISCARDED.has(n.status)) continue;
    total++;
    const was = before.get(n.ruleId!);
    if (was !== undefined && DISCARDED.has(was)) continue;
    const facts = factsFeeding(cur, n.ruleId!);
    discarded.push({
      ruleId: n.ruleId!,
      label: ruleLabel(n.ruleId!),
      because: facts.length
        ? "con " + facts.join(" · ") + " no se cumple «" + ruleReason(n.ruleId!) + "»"
        : "ningún valor de los datos que faltan puede activarla con lo que ya sabemos",
    });
  }
  const prevPruned = new Set((prev?.prunedSlots ?? []).map((p) => p.slot));
  const prunedSlots = cur.prunedSlots.filter((p) => !prevPruned.has(p.slot)).map((p) => ({ slot: p.slot, label: slotLabel(p.slot), why: p.explanation }));
  const activeRules = ruleNodes(cur)
    .filter((n) => n.status === "decisive" || n.status === "conditional")
    .map((n) => ({ ruleId: n.ruleId!, label: ruleLabel(n.ruleId!), state: n.status as "decisive" | "conditional" }));
  const prevFacts = new Map((prev?.normalizedFacts ?? []).map((f) => [f.slot, f.value]));
  const newFacts = cur.normalizedFacts.filter((f) => prevFacts.get(f.slot) !== f.value).map((f) => slotLabel(f.slot) + " = " + fmtFact(f.slot, f.value));
  return { discardedRules: discarded, prunedSlots, activeRules, newFacts, totalDiscarded: total };
}

export interface StopExplanation {
  readonly kind: "ready" | "tripped" | "manual";
  readonly title: string;
  readonly bullets: readonly string[];
}

/** Por qué el motor deja de pedir información (null si todavía pregunta). */
export function explainStop(e: CounterfactualEvaluation, hasQuestion: boolean, skipped: readonly string[]): StopExplanation | null {
  const rules = ruleNodes(e);
  if (e.status === "tripped") {
    const id = e.triggeredRuleIds[0] ?? "";
    return {
      kind: "tripped",
      title: "Deja de preguntar: se disparó una bandera roja (" + ruleLabel(id) + ")",
      bullets: [
        "Regla " + id + ": " + ruleReason(id),
        "Con una urgencia confirmada ninguna respuesta nueva puede cambiar la conducta: seguir preguntando solo demora la derivación.",
        "El LLM no participa: ninguna respuesta del modelo puede relajar ni anular esta alerta del protocolo.",
      ],
    };
  }
  if (e.canProceedToDiagnosis) {
    const discarded = rules.filter((n) => DISCARDED.has(n.status)).length;
    const spontaneous = rules.filter((n) => !DISCARDED.has(n.status)).map((n) => ruleLabel(n.ruleId!));
    const required = PEDIATRIC_PROTOCOL.slots.filter((s) => s.tier === "required").map((s) => s.label);
    return {
      kind: "ready",
      title: "Deja de preguntar: screening obligatorio completo y ninguna rama de urgencia abierta",
      bullets: [
        discarded + " de " + rules.length + " reglas de urgencia quedaron descartadas con los datos del caso: ninguna se cumple.",
        ...(spontaneous.length
          ? ["Las otras " + spontaneous.length + " son señales de alarma de reporte espontáneo (" + spontaneous.join(", ") + "): no se mencionaron y NO se dan por descartadas; si aparecen, el caso escala a urgencia."]
          : []),
        "Datos obligatorios completos: " + required.join(", ") + ".",
        "El screening obligatorio del protocolo está completo y no queda ninguna pregunta decisiva o condicional: preguntar más del screening no cambia la rama.",
        "Rama C_READY_FOR_DX → listo para consultar al LLM los diagnósticos posibles.",
      ],
    };
  }
  if (!hasQuestion) {
    return {
      kind: "manual",
      title: "Deja de preguntar: queda para revisión manual de Pablo",
      bullets: [
        e.needsManualReview ? "Se agotó el presupuesto de turnos sin cierre." : "Quedan datos que no supiste responder: " + skipped.map(slotLabel).join(", ") + ".",
        "Sin esos datos el motor no puede descartar todas las urgencias: no se habilita el diagnóstico automático.",
      ],
    };
  }
  return null;
}

