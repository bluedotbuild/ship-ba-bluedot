/**
 * JSON canónico: claves de objetos ordenadas recursivamente, sin espacios,
 * -0 → 0, propiedades undefined omitidas. Mismo input lógico → mismo string bit a bit.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new Error("canonicalJson: número no finito");
      return JSON.stringify(Object.is(value, -0) ? 0 : value);
    case "string":
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        return "[" + value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",") + "]";
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort();
      return "{" + keys.map((key) => JSON.stringify(key) + ":" + canonicalJson(record[key])).join(",") + "}";
    }
    default:
      throw new Error("canonicalJson: tipo no serializable (" + typeof value + ")");
  }
}
