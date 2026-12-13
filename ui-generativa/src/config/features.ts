/**
 * Flags de producto, en un solo lugar.
 *
 * audio: botones para reproducir sonido (AudioPrompt "Escuchar", parlante por opción y
 * lectura en voz alta de ayuda/confirmación). Apagado por decisión de producto (dic 2026).
 * Con audio=false:
 *   - selectComponentFamily no exige ni permite AudioPrompt;
 *   - el validador no exige audio por opción (R4) ni alternativa de audio (R7);
 *   - la plantilla, el mock y el prompt no generan audio;
 *   - los componentes no muestran botones de sonido.
 * Volver a true reactiva todo el circuito (y sus reglas) sin otros cambios.
 */
export const FEATURES = {
  audio: false,
}
