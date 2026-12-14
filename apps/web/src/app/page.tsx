import type { Metadata } from "next";
import { DemoIndex } from "@/components/DemoIndex";

export const metadata: Metadata = {
  title: "Upa Harness · Traé tu LLM. Upa Harness pone el protocolo, la urgencia y la firma.",
  description: "Proyecto presentado en Ship BA 2026 (13/12/2026). Upa Harness aplica tres técnicas en secuencia: el grafo del protocolo del médico, Jev por inferencia bayesiana y el LLM, que pregunta y da el diagnóstico.",
};

/** Dinámica: la tarjeta de Harness chequea en cada request si /harness ya existe. */
export const dynamic = "force-dynamic";

/** Landing = entregable de Ship BA: índice Graph · Jev · Harness. */
export default async function Home() {
  return <DemoIndex />;
}
