import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { API_BASE, handleCaregiver, handleHealth, handlePanel } from "./handlers";
import { hasLlm, llmModel, loadEnv } from "./llm";

/** Server local para `npm run dev`. En el monorepo, los mismos handlers los montan route handlers de Next. */
loadEnv();

const API_PORT = Number(process.env.API_PORT ?? 8797);

export const app = new Hono();
app.get(`${API_BASE}/health`, () => handleHealth());
app.post(`${API_BASE}/panel`, (c) => handlePanel(c.req.raw));
app.post(`${API_BASE}/caregiver`, (c) => handleCaregiver(c.req.raw));

serve({ fetch: app.fetch, port: API_PORT }, (info) => {
  console.log(
    `[api] escuchando en http://localhost:${info.port}${API_BASE} — LLM: ${hasLlm() ? (llmModel() ?? "sin modelo") : "no (modo mock)"}`,
  );
});
