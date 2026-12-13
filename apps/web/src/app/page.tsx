import type { Metadata } from "next";
import { DemoIndex } from "@/components/DemoIndex";

export const metadata: Metadata = {
  title: "Upa · Traé tu LLM. Upa pone el protocolo, la urgencia y la firma.",
  description: "El harness clínico para healthtechs: tres formas de elegir las preguntas sobre el mismo protocolo (Graph, Jev y Harness), veto de urgencias y firma del pediatra.",
};

/** Dinámica: la tarjeta de Harness chequea en cada request si /harness ya existe. */
export const dynamic = "force-dynamic";

/** Landing = entregable de Ship BA: índice Graph · Jev · Harness. */
export default async function Home() {
  return <DemoIndex />;
}
