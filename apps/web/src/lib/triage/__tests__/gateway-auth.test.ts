import { describe, expect, it } from "vitest";
import { DEFAULT_TRIAGE_MODEL, hasGatewayAuth, modelExtractorFromEnv } from "../extractor";
import { diagnosisModelFromEnv } from "../diagnosis";

describe("credencial de AI Gateway", () => {
  it("demo archivada: LLM apagado por defecto, aunque haya clave u OIDC de Vercel", () => {
    for (const env of [{ VERCEL: "1" }, { AI_GATEWAY_API_KEY: "k" }, { VERCEL_OIDC_TOKEN: "t" }]) {
      expect(hasGatewayAuth(env)).toBe(false);
      expect(hasGatewayAuth({ ...env, LLM_DISABLED: "1" })).toBe(false);
      expect(modelExtractorFromEnv(env)).toBeNull();
      expect(diagnosisModelFromEnv(env)).toBeNull();
    }
  });

  it("en un deployment de Vercel usa OIDC sin AI_GATEWAY_API_KEY", () => {
    expect(hasGatewayAuth({ VERCEL: "1", LLM_DISABLED: "0" })).toBe(true);
    expect(modelExtractorFromEnv({ VERCEL: "1", LLM_DISABLED: "0" })).not.toBeNull();
    expect(diagnosisModelFromEnv({ VERCEL: "1", LLM_DISABLED: "0" })?.id).toBe("gateway:" + DEFAULT_TRIAGE_MODEL);
  });

  it("en local acepta la key o el token de `vercel env pull`", () => {
    expect(hasGatewayAuth({ AI_GATEWAY_API_KEY: "k", LLM_DISABLED: "0" })).toBe(true);
    expect(hasGatewayAuth({ VERCEL_OIDC_TOKEN: "t", LLM_DISABLED: "0" })).toBe(true);
  });

  it("sin credencial queda 100 % determinístico", () => {
    expect(hasGatewayAuth({})).toBe(false);
    expect(hasGatewayAuth({ AI_GATEWAY_API_KEY: "  ", VERCEL: "0" })).toBe(false);
    expect(modelExtractorFromEnv({})).toBeNull();
    expect(diagnosisModelFromEnv({})).toBeNull();
  });

  it("el modelo por defecto usa el id del catálogo del Gateway (versión con punto)", () => {
    expect(DEFAULT_TRIAGE_MODEL).toBe("anthropic/claude-opus-5.5");
  });
});
