import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode, command }) => {
  // Solo lee el puerto del proxy; la clave nunca se expone (no tiene prefijo VITE_).
  const env = loadEnv(mode, process.cwd(), "");
  const apiPort = Number(process.env.API_PORT ?? env.API_PORT ?? 8797);
  return {
    // En el monorepo se sirve en https://…/harness (apps/web copia el build a public/harness). En dev, en la raíz.
    base: command === "build" ? (process.env.HARNESS_BASE ?? "/harness/") : "/",
    plugins: [react(), tailwindcss()],
    server: {
      port: 5180,
      proxy: { "/api": `http://localhost:${apiPort}` },
    },
    test: {
      include: ["tests/**/*.test.ts"],
      environment: "node",
    },
  };
});
