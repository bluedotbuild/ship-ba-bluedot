import { slotValueIssue, type FactSlotId } from "@upa/contracts";
import type { ComparisonOp, Condition } from "./types";

export type FactLookup = (slot: FactSlotId) => number | boolean | undefined;

/**
 * Lógica de tres valores: true / false / null (= depende de datos que faltan).
 * Es la base de los contrafactuales: una regla en null todavía puede disparar.
 */
export function evalCondition(condition: Condition, get: FactLookup): boolean | null {
  switch (condition.type) {
    case "comparison": {
      const value = get(condition.slot);
      if (value === undefined) return null;
      return compare(value, condition.op, condition.value);
    }
    case "age_band": {
      const age = get("age_months");
      if (age === undefined) return null;
      if (typeof age !== "number") return false;
      if (age < condition.minMonths) return false;
      if (condition.maxMonths !== null && age >= condition.maxMonths) return false;
      return true;
    }
    case "all": {
      let unknown = false;
      for (const child of condition.of) {
        const r = evalCondition(child, get);
        if (r === false) return false;
        if (r === null) unknown = true;
      }
      return unknown ? null : condition.of.length > 0;
    }
    case "any": {
      let unknown = false;
      for (const child of condition.of) {
        const r = evalCondition(child, get);
        if (r === true) return true;
        if (r === null) unknown = true;
      }
      return unknown ? null : false;
    }
  }
}

function compare(left: number | boolean, op: ComparisonOp, right: number | boolean): boolean {
  if (typeof left !== typeof right) return false;
  if (typeof left === "boolean") return op === "eq" && left === right;
  const l = left as number;
  const r = right as number;
  switch (op) {
    case "lt":
      return l < r;
    case "lte":
      return l <= r;
    case "gt":
      return l > r;
    case "gte":
      return l >= r;
    case "eq":
      return l === r;
  }
}

/** Slots que referencia una condición (age_band → age_months), sin duplicados, en orden de aparición. */
export function slotsInCondition(condition: Condition, out: FactSlotId[] = []): FactSlotId[] {
  switch (condition.type) {
    case "comparison":
      if (!out.includes(condition.slot)) out.push(condition.slot);
      break;
    case "age_band":
      if (!out.includes("age_months")) out.push("age_months");
      break;
    case "all":
    case "any":
      for (const child of condition.of) slotsInCondition(child, out);
      break;
  }
  return out;
}

/** Valores de prueba para los contrafactuales de un slot: cortes ±0,1 (números) o true/false. */
export function candidateValues(condition: Condition, slot: FactSlotId, kind: "number" | "boolean", out: (number | boolean)[] = []): (number | boolean)[] {
  if (kind === "boolean") return [true, false];
  const push = (v: number) => {
    const r = Math.round(v * 10) / 10;
    if (!out.includes(r)) out.push(r);
  };
  switch (condition.type) {
    case "comparison":
      if (condition.slot === slot && typeof condition.value === "number") {
        push(condition.value);
        push(condition.value + 0.1);
        push(condition.value - 0.1);
      }
      break;
    case "age_band":
      if (slot === "age_months") {
        push(condition.minMonths);
        if (condition.maxMonths !== null) push(condition.maxMonths - 1);
      }
      break;
    case "all":
    case "any":
      for (const child of condition.of) candidateValues(child, slot, kind, out);
      break;
  }
  return out;
}

const OP_SYMBOL: Record<ComparisonOp, string> = { lt: "<", lte: "≤", gt: ">", gte: "≥", eq: "=" };

/** Texto de las condiciones de una regla sobre un slot, ej. "respiratory_rate ≥ 60". */
export function describeSlotCondition(condition: Condition, slot: FactSlotId): string {
  const parts: string[] = [];
  const walk = (c: Condition) => {
    if (c.type === "comparison" && c.slot === slot) parts.push(slot + " " + OP_SYMBOL[c.op] + " " + String(c.value));
    else if (c.type === "age_band" && slot === "age_months") {
      parts.push(
        c.maxMonths === null
          ? "age_months ≥ " + c.minMonths
          : c.minMonths === 0
            ? "age_months < " + c.maxMonths
            : c.minMonths + " ≤ age_months < " + c.maxMonths,
      );
    } else if (c.type === "all" || c.type === "any") c.of.forEach(walk);
  };
  walk(condition);
  return parts.join(" y ");
}

/** Requisito atómico sobre un slot faltante (una comparación o una banda de edad). */
export interface Requirement {
  readonly slot: FactSlotId;
  readonly atom: Condition;
}

/** Conjunto de requisitos que, cumplidos todos juntos, hacen verdadera la condición. */
export type RequirementSet = readonly Requirement[];

function atomKind(atom: Condition): "number" | "boolean" {
  return atom.type === "comparison" && typeof atom.value === "boolean" ? "boolean" : "number";
}

/** Un valor del slot que satisface todos los átomos dados (o undefined si se contradicen, ej. edad < 3 y ≥ 12). */
export function satisfyingValue(slot: FactSlotId, atoms: readonly Condition[]): number | boolean | undefined {
  if (atoms.length === 0) return undefined;
  const kind = atomKind(atoms[0]!);
  const candidates: (number | boolean)[] = kind === "boolean" ? [true, false] : [];
  if (kind === "number") for (const atom of atoms) candidateValues(atom, slot, kind, candidates);
  // Solo valores fisiológicamente admisibles (dominio de contracts).
  return candidates.find((value) => slotValueIssue(slot, value) === null && atoms.every((atom) => evalCondition(atom, (s) => (s === slot ? value : undefined)) === true));
}

function consistent(set: RequirementSet): boolean {
  const bySlot = new Map<FactSlotId, Condition[]>();
  for (const r of set) bySlot.set(r.slot, [...(bySlot.get(r.slot) ?? []), r.atom]);
  for (const [slot, atoms] of bySlot) if (atoms.length > 1 && satisfyingValue(slot, atoms) === undefined) return false;
  return true;
}

const reqKey = (r: Requirement) => JSON.stringify([r.slot, r.atom]);

function minimize(sets: RequirementSet[]): RequirementSet[] {
  const keyed = sets.map((set) => {
    const keys = [...new Set(set.map(reqKey))].sort();
    const uniq = keys.map((k) => set.find((r) => reqKey(r) === k)!);
    return { set: uniq, keys };
  });
  keyed.sort((a, b) => a.keys.length - b.keys.length || (a.keys.join("|") < b.keys.join("|") ? -1 : 1));
  const out: { set: RequirementSet; keys: string[] }[] = [];
  for (const k of keyed) {
    if (out.some((o) => o.keys.every((key) => k.keys.includes(key)))) continue; // superset (o igual) de uno ya incluido
    out.push(k);
  }
  return out.map((o) => o.set);
}

/**
 * Conjuntos mínimos de requisitos (sobre slots faltantes) que harían verdadera la condición dados los hechos
 * conocidos. [] = imposible; [[]] = ya es verdadera. Base de los contrafactuales en 3 estados:
 * un slot es decisive si aparece solo en un conjunto, conditional si aparece acompañado, pruned si no aparece.
 */
export function requirementSets(condition: Condition, get: FactLookup): RequirementSet[] {
  switch (condition.type) {
    case "comparison":
    case "age_band": {
      const r = evalCondition(condition, get);
      if (r === true) return [[]];
      if (r === false) return [];
      return [[{ slot: condition.type === "comparison" ? condition.slot : "age_months", atom: condition }]];
    }
    case "all": {
      let acc: RequirementSet[] = [[]];
      for (const child of condition.of) {
        const sets = requirementSets(child, get);
        if (sets.length === 0) return [];
        const next: RequirementSet[] = [];
        for (const a of acc) for (const b of sets) {
          const merged = [...a, ...b];
          if (consistent(merged)) next.push(merged);
        }
        if (next.length === 0) return [];
        acc = minimize(next);
      }
      return acc;
    }
    case "any":
      return minimize(condition.of.flatMap((child) => requirementSets(child, get)));
  }
}
