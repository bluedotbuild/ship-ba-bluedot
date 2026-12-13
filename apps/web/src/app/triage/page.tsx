import type { Metadata } from "next";
import TriageDemo from "@/components/triage/TriageDemo";

export const metadata: Metadata = {
  title: "Upa · Demo Split-Screen de triage — Ship BA 2026",
  description: "Motor neuro-simbólico de triage pediátrico: grafo de preguntas y poda en vivo, auditoría SHA-256 y replay de 200 casos.",
};

export default function TriagePage() {
  return <TriageDemo />;
}
