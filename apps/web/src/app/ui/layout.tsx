import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@upa/ui-generativa/styles.css";

export const metadata: Metadata = {
  title: "Upa — Prototipo de UI generativa",
  description: "Chat de triage con UI generativa en vivo (prototipo).",
};

export default function UiLayout({ children }: { children: ReactNode }) {
  return children;
}
