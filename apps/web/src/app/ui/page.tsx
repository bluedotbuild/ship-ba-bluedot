"use client";

import { App } from "@upa/ui-generativa/web";
import { useEffect, useState } from "react";

/**
 * Prototipo de UI generativa (paquete @upa/ui-generativa).
 *   /ui           chat conversacional con UI generativa en vivo
 *   /ui?galeria   galería con una pregunta por cada componente
 * La app lee window.location, así que se monta solo en el cliente.
 */
export default function UiPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? <App apiBase="/api/ui" /> : null;
}
