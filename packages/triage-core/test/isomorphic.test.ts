import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../src", import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("isomorfismo (Node + browser)", () => {
  it("src no importa APIs exclusivas de Node ni usa sus globales", () => {
    const forbidden = /from\s+["'](node:[^"']+|fs|crypto|path|os|buffer|child_process)["']|require\(|\bprocess\.|\bBuffer\b|__dirname/;
    for (const f of files(SRC)) {
      expect(forbidden.test(readFileSync(f, "utf8")), f).toBe(false);
    }
  });
  it("nunca se escribe en español la palabra prohibida (siempre triage)", () => {
    for (const f of files(SRC)) expect(new RegExp("tria" + "je", "i").test(readFileSync(f, "utf8")), f).toBe(false);
  });
});
