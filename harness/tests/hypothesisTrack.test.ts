import { describe, expect, it } from "vitest";
import { findMatching, labelSimilarity, trackHypotheses } from "../src/core/hypothesisTrack";
import { buildPanelUserMessage } from "../src/engine/prompt";
import { baseState } from "./helpers";

describe("seguimiento de hipótesis entre turnos", () => {
  it("une renombres de la misma hipótesis y separa hipótesis distintas", () => {
    expect(labelSimilarity("Otitis media aguda derecha", "Otitis media aguda")).toBeGreaterThanOrEqual(0.5);
    expect(labelSimilarity("Otitis", "Otitis media aguda")).toBeGreaterThanOrEqual(0.5);
    expect(labelSimilarity("Neumonía", "neumonia bacteriana")).toBeGreaterThanOrEqual(0.5);
    expect(labelSimilarity("Infección viral respiratoria", "Infección urinaria")).toBeLessThan(0.5);
    expect(labelSimilarity("Gastroenteritis", "Otitis")).toBe(0);
  });

  it("arma series continuas con renombres, entradas y salidas del top 3", () => {
    const series = trackHypotheses([
      { key: "1", differential: [{ label: "Otitis media aguda derecha", p: 0.6 }, { label: "Cuadro viral", p: 0.2 }, { label: "Infección urinaria", p: 0.1 }] },
      { key: "2", differential: [{ label: "Otitis media aguda", p: 0.7 }, { label: "Cuadro viral autolimitado", p: 0.15 }, { label: "Faringitis", p: 0.05 }] },
      { key: "3", differential: [{ label: "Otitis media aguda", p: 0.85 }, { label: "Faringitis", p: 0.05 }, { label: "Infección urinaria", p: 0.03 }] },
    ]);
    const otitis = series.find((s) => s.label === "Otitis media aguda")!;
    expect(otitis.points).toEqual([0.6, 0.7, 0.85]);
    expect(otitis.aliases).toEqual(["Otitis media aguda derecha", "Otitis media aguda"]);
    expect(series.find((s) => s.label.startsWith("Cuadro viral"))!.points).toEqual([0.2, 0.15, null]);
    expect(series.find((s) => s.label === "Faringitis")!.points).toEqual([null, 0.05, 0.05]);
    expect(series.find((s) => s.label === "Infección urinaria")!.points).toEqual([0.1, null, 0.03]);
    expect(series.map((s) => s.id)).toEqual([0, 1, 2, 3]);
    expect(series.every((s) => s.points.length === 3)).toBe(true);
  });

  it("una serie se usa como mucho una vez por lectura", () => {
    const series = trackHypotheses([
      { key: "1", differential: [{ label: "Otitis media", p: 0.5 }] },
      { key: "2", differential: [{ label: "Otitis media aguda", p: 0.4 }, { label: "Otitis media serosa", p: 0.3 }] },
    ]);
    expect(series).toHaveLength(2);
  });

  it("findMatching encuentra la equivalente en el diferencial anterior", () => {
    const prev = [{ label: "Otitis media aguda derecha", p: 0.6 }, { label: "Cuadro viral", p: 0.2 }];
    expect(findMatching("Otitis media aguda", prev)?.p).toBe(0.6);
    expect(findMatching("Neumonía", prev)).toBeUndefined();
  });

  it("el mensaje al panel incluye su diferencial anterior y pide etiquetas estables", () => {
    const msg = buildPanelUserMessage(baseState(), [], false, {
      previousDifferential: [{ label: "Otitis media aguda", p: 0.6 }],
    });
    expect(msg).toContain("Tu diferencial del turno anterior");
    expect(msg).toContain("- Otitis media aguda: 0.60");
    expect(msg).toMatch(/EXACTAMENTE la misma etiqueta/);
    expect(buildPanelUserMessage(baseState(), [])).not.toContain("Tu diferencial del turno anterior");
  });
});

describe("loop: diferencial anterior", () => {
  it("runCase pasa al motor el diferencial aceptado del turno anterior", async () => {
    const { runCase } = await import("../src/engine/loop");
    const { MockPanelEngine } = await import("../src/engine/mockEngine");
    const { MockCaregiver } = await import("../src/engine/mockCaregiver");
    const { SCENARIOS } = await import("../src/fixtures/scenarios");
    const scenario = SCENARIOS[0]!;
    const inner = new MockPanelEngine(scenario.id);
    const seen: (number | undefined)[] = [];
    const engine = {
      kind: "mock" as const,
      next: (state: Parameters<typeof inner.next>[0], ctx?: Parameters<typeof inner.next>[1]) => {
        seen.push(ctx?.previousDifferential?.length);
        return inner.next(state, ctx);
      },
    };
    await runCase(engine, new MockCaregiver(scenario), scenario);
    expect(seen[0]).toBeUndefined();
    expect(seen.slice(1).every((n) => n !== undefined && n > 0)).toBe(true);
  });
});
