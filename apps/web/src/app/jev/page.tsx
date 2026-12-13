import type { Metadata } from "next";
import TriageDemo from "@/components/triage/TriageDemo";

export const metadata: Metadata = {
  title: "Upa · Jev — interrogatorio dinámico de triage pediátrico",
  description: "Jev elige cada pregunta por información, corta cuando ya no aporta y le pasa el caso al LLM. Pantalla dividida familia / médico.",
};

/** /jev: demo guiada en pantalla dividida (familia a la izquierda, Jev / vista médico a la derecha). */
export default function JevPage() {
  return <TriageDemo />;
}
