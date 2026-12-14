/** Aviso visible en todas las páginas de Next: la demo quedó archivada con el LLM apagado. */
export function ArchiveBanner() {
  return (
    <p
      role="note"
      className="border-b border-line bg-brand-tint px-4 py-1.5 text-center text-xs font-semibold text-brand-deep sm:text-sm"
    >
      <span aria-hidden="true">🗄 </span>Demo archivada: LLM desactivado, modo simulado
    </p>
  );
}

/** Descargo médico visible en todas las páginas de Next. */
export function MedicalDisclaimer() {
  return (
    <p role="note" className="border-b border-line bg-white px-4 py-1 text-center text-xs text-slate-700">
      <span aria-hidden="true">⚕ </span>No es un dispositivo médico y no reemplaza la consulta con un profesional. Casos simulados.
    </p>
  );
}
