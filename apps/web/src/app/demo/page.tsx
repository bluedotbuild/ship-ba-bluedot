import type { Metadata } from "next";
import TriageDemo from "@/components/triage/TriageDemo";

export const metadata: Metadata = {
  title: "Upa · Demo de triage pediátrico — Ship BA 2026",
  description: "Demo guiada de Upa: caso base → consulta → preguntas con poda en vivo → diagnóstico con LLM → tratamiento firmado.",
};

/** Misma experiencia que /triage (demo guiada + Online por default), en la URL corta del pitch: shipba.bluedot.build/demo. */
export default function DemoPage() {
  return <TriageDemo />;
}
