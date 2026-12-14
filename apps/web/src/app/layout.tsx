import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { ArchiveBanner, MedicalDisclaimer } from "@/components/ArchiveBanner";
import "./globals.css";

export const metadata: Metadata = {
  title: "Upa Harness — Ship BA 2026",
  description: "Presentado en Ship BA 2026 (13/12/2026). Traé tu LLM. Upa Harness pone el protocolo, la urgencia y la firma.",
  openGraph: { title: "Upa Harness — Ship BA 2026", description: "Presentado en Ship BA 2026 (13/12/2026). Traé tu LLM. Upa Harness pone el protocolo, la urgencia y la firma.", siteName: "Upa Harness", type: "website" },
  twitter: { card: "summary", title: "Upa Harness — Ship BA 2026", description: "Presentado en Ship BA 2026 (13/12/2026). Traé tu LLM. Upa Harness pone el protocolo, la urgencia y la firma." },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-AR">
      <body className="min-h-screen antialiased">
        <ArchiveBanner />
        <MedicalDisclaimer />
        {children}
      </body>
    </html>
  );
}
