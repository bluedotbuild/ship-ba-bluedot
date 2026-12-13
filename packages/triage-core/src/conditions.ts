import type { FactSlotId } from "@upa/contracts";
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
