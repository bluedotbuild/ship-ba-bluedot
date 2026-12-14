import { afterEach, describe, expect, it, vi } from "vitest";
import { BYOK_HEADER, byokFromRequest, currentByok, parseByokKey, redactSecrets, safeErrorMessage, withByok } from "../byok";
import { checkRateLimit, clientIp, resetRateLimitForTests } from "../rate-limit";
import { handleJson } from "../http";
import { z } from "zod";
import { llmStageAvailable } from "@/lib/pipeline/llm-stage";
import { modelExtractorForRequest } from "../extractor";

const GW = "gw_test_key_0123456789abcdef";
const ANT = "sk-ant-test-0123456789abcdef";

describe("BYOK", () => {
  it("detecta el proveedor por prefijo y rechaza formatos raros", () => {
    expect(parseByokKey(GW)?.provider).toBe("gateway");
    expect(parseByokKey(ANT)?.provider).toBe("anthropic");
    expect(parseByokKey("corta")).toBeNull();
    expect(parseByokKey("con espacio adentro 1234567890")).toBeNull();
    expect(parseByokKey(null)).toBeNull();
  });

  it("la key solo existe durante el pedido", async () => {
    const req = new Request("http://x/api/pipeline/run", { method: "POST", headers: { [BYOK_HEADER]: GW } });
    expect(currentByok()).toBeNull();
    await withByok(byokFromRequest(req), async () => {
      expect(currentByok()?.key).toBe(GW);
      expect(llmStageAvailable({ LLM_DISABLED: "1" })).toBe(true);
      expect(modelExtractorForRequest({ LLM_DISABLED: "1" })).not.toBeNull();
    });
    expect(currentByok()).toBeNull();
    expect(llmStageAvailable({ LLM_DISABLED: "1" })).toBe(false);
    expect(modelExtractorForRequest({ LLM_DISABLED: "1" })).toBeNull();
  });

  it("redacta la key de errores y logs", () => {
    withByok({ provider: "gateway", key: GW }, () => {
      expect(redactSecrets("falló con " + GW)).not.toContain(GW);
      expect(safeErrorMessage(new Error("401 invalid key " + GW))).not.toContain(GW);
    });
    expect(redactSecrets("x " + ANT)).not.toContain(ANT);
  });

  it("un error inesperado no devuelve ni loguea la key", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const req = new Request("http://x/api/consult", { method: "POST", headers: { "content-type": "application/json", [BYOK_HEADER]: ANT }, body: "{}" });
    const res = await handleJson(req, z.object({}), async () => { throw new Error("boom " + ANT); });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(ANT);
    expect(JSON.stringify(spy.mock.calls)).not.toContain(ANT);
    spy.mockRestore();
  });
});

describe("rate limit por IP", () => {
  afterEach(() => resetRateLimitForTests());

  it("corta al pasar el límite y se reinicia en la ventana siguiente", () => {
    const env = { API_RATE_LIMIT: "3", API_RATE_WINDOW_MS: "1000" };
    const t0 = 1_000_000;
    expect([1, 2, 3].map(() => checkRateLimit("1.1.1.1", t0, env).ok)).toEqual([true, true, true]);
    expect(checkRateLimit("1.1.1.1", t0, env).ok).toBe(false);
    expect(checkRateLimit("2.2.2.2", t0, env).ok).toBe(true);
    expect(checkRateLimit("1.1.1.1", t0 + 1001, env).ok).toBe(true);
  });

  it("toma la primera IP de x-forwarded-for", () => {
    expect(clientIp(new Request("http://x", { headers: { "x-forwarded-for": "9.9.9.9, 10.0.0.1" } }))).toBe("9.9.9.9");
  });

  it("handleJson responde 429 con retry-after", async () => {
    process.env.API_RATE_LIMIT = "1";
    try {
      const mk = () => new Request("http://x/api/consult", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "8.8.8.8" }, body: "{}" });
      expect((await handleJson(mk(), z.object({}), async () => ({}))).status).toBe(200);
      const r = await handleJson(mk(), z.object({}), async () => ({}));
      expect(r.status).toBe(429);
      expect(r.headers.get("retry-after")).toBeTruthy();
    } finally {
      delete process.env.API_RATE_LIMIT;
    }
  });
});
