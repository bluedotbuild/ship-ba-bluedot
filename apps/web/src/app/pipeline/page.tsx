import type { Metadata } from "next";
import { PipelineDemo } from "@/components/pipeline/PipelineDemo";

export const metadata: Metadata = {
  title: "Upa Harness · Pipeline Graph → Jev → LLM",
  description: "Las tres técnicas del pitch de Ship BA 2026 conectadas: protocolo determinístico (Graph), Jev por inferencia bayesiana y el LLM para las preguntas nuevas y el diagnóstico.",
};

export default function PipelinePage() {
  return <PipelineDemo />;
}
