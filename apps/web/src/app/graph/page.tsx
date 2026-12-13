import type { Metadata } from "next";
import TriageDemo from "@/components/triage/TriageDemo";

export const metadata: Metadata = {
  title: "Upa · Graph — el protocolo de triage como grafo",
  description: "Primera versión de Upa: la consulta y el árbol de decisión del protocolo pediátrico dibujado como grafo, con poda en vivo.",
};

/** /graph: la primera versión (pestaña «Consulta + Grafo» de /triage, SVG o React Flow). /triage sigue igual. */
export default function GraphPage() {
  return <TriageDemo initialTab="consulta" />;
}
