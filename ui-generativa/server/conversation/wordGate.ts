/**
 * Compuerta de streaming para texto libre: deja pasar el texto de a PALABRAS completas
 * y solo si el texto acumulado sigue cumpliendo las reglas. Así una palabra bloqueada
 * nunca llega a verse a medias ("medic…").
 */
import type { ValidationError } from '../../src/validator/validate'

export class WordGate {
  private raw = ''
  private shown = ''
  private blocked = false
  constructor(private readonly check: (text: string) => ValidationError[]) {}

  get text() {
    return this.shown
  }

  push(delta: string): { text: string; changed: boolean; blocked: boolean; errors?: ValidationError[] } {
    if (this.blocked) return { text: this.shown, changed: false, blocked: true }
    this.raw += delta
    // Hasta el último separador: lo que sigue puede ser una palabra a medias.
    const cut = Math.max(this.raw.lastIndexOf(' '), this.raw.lastIndexOf('\n'))
    if (cut < 0) return { text: this.shown, changed: false, blocked: false }
    const candidate = this.raw.slice(0, cut).trimStart()
    if (candidate === this.shown) return { text: this.shown, changed: false, blocked: false }
    const errors = this.check(candidate)
    if (errors.length) {
      this.blocked = true
      return { text: this.shown, changed: false, blocked: true, errors }
    }
    this.shown = candidate
    return { text: this.shown, changed: true, blocked: false }
  }

  /** Texto completo (incluida la última palabra), para la validación final. */
  flush(): string {
    if (!this.blocked) this.shown = this.raw.trim()
    return this.shown
  }
}
