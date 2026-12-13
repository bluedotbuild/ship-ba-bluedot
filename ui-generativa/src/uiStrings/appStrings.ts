/**
 * Textos del "cromo" de la app V2 (wizard, resumen, navegación, emergencia). es-AR,
 * centralizados para poder traducirlos. Los textos de las PREGUNTAS no van acá: salen
 * del nodo (i18n) y de uiStrings, que valida el validador.
 */
export const APP = {
  demoBanner: 'Demo — no reemplaza a un profesional de salud',
  credits: 'Pictogramas: Health Icons (CC0)',
  emergency: 'Es una emergencia',
  emergencyTitle: 'Si es una emergencia',
  emergencyBody:
    'Llamá ya mismo al número de emergencias de tu zona o andá a la guardia más cercana. Esta app es una demo y no puede ayudarte en una emergencia.',
  close: 'Cerrar',
  navChat: 'Chat',
  navGallery: 'Galería',
  navOnboarding: 'Preguntas iniciales',
  start: 'Sí, seguimos',
  welcomeTitle: 'Antes de empezar',
  back: 'Atrás',
  previous: 'Antes respondiste:',
  readbackTitle: 'Revisá el dato',
  readback: (v: string) => `Escribiste ${v}. ¿Es correcto?`,
  readbackYes: 'Sí, es correcto',
  readbackFix: 'Corregir',
  summaryTitle: 'Resumen',
  summaryIntro: 'Este es el perfil armado con tus respuestas. No incluye el nombre del niño.',
  flagsTitle: 'Para revisar',
  flagsNone: 'Nada para revisar.',
  copy: 'Copiar JSON',
  copied: 'Copiado',
  goOn: 'Seguir con las preguntas',
  restart: 'Volver a empezar',
  flags: {
    reported_healthy_but_has_history: 'Se indicó que es sano, pero hay antecedentes (remedios, internación, cirugía o algo en el control).',
    weight_stale: 'El peso no es de este mes o no se recuerda cuándo se midió.',
    vaccines_incomplete_or_unknown: 'Vacunas incompletas o desconocidas.',
  } as Record<string, string>,
} as const
