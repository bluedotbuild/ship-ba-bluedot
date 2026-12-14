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
