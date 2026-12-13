/**
 * Parser seguro de `show_if` (sin eval).
 * Gramática soportada (y nada más):
 *   expr   := IDENT ("==" | "!=") VALUE
 *           | IDENT "in" "[" VALUE ("," VALUE)* "]"
 *   IDENT, VALUE := [A-Za-z0-9_]+
 */
export type ShowIfExpr = { op: '==' | '!='; id: string; value: string } | { op: 'in'; id: string; values: string[] }

type Token = { kind: 'word' | 'eq' | 'neq' | 'lbr' | 'rbr' | 'comma'; text: string }

const WORD = /[A-Za-z0-9_]/

function tokenize(input: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < input.length) {
    const ch = input.charAt(i)
    if (ch === ' ' || ch === '\t') {
      i++
    } else if (WORD.test(ch)) {
      let j = i
      while (j < input.length && WORD.test(input.charAt(j))) j++
      tokens.push({ kind: 'word', text: input.slice(i, j) })
      i = j
    } else if (input.startsWith('==', i)) {
      tokens.push({ kind: 'eq', text: '==' })
      i += 2
    } else if (input.startsWith('!=', i)) {
      tokens.push({ kind: 'neq', text: '!=' })
      i += 2
    } else if (ch === '[') {
      tokens.push({ kind: 'lbr', text: ch })
      i++
    } else if (ch === ']') {
      tokens.push({ kind: 'rbr', text: ch })
      i++
    } else if (ch === ',') {
      tokens.push({ kind: 'comma', text: ch })
      i++
    } else {
      throw new ShowIfSyntaxError(`carácter inesperado "${ch}" en la posición ${i}`)
    }
  }
  return tokens
}

export class ShowIfSyntaxError extends Error {
  constructor(message: string) {
    super(`show_if inválido: ${message}`)
    this.name = 'ShowIfSyntaxError'
  }
}

export function parseShowIf(input: string): ShowIfExpr {
  const tokens = tokenize(input.trim())
  let pos = 0
  const peek = (): Token | undefined => tokens[pos]
  const expect = (kind: Token['kind']): Token => {
    const t = tokens[pos]
    if (!t || t.kind !== kind) throw new ShowIfSyntaxError(`se esperaba ${kind} en el token ${pos}`)
    pos++
    return t
  }

  const id = expect('word').text
  const opTok = peek()
  let expr: ShowIfExpr
  if (opTok?.kind === 'eq' || opTok?.kind === 'neq') {
    pos++
    expr = { op: opTok.kind === 'eq' ? '==' : '!=', id, value: expect('word').text }
  } else if (opTok?.kind === 'word' && opTok.text === 'in') {
    pos++
    expect('lbr')
    const values = [expect('word').text]
    while (peek()?.kind === 'comma') {
      pos++
      values.push(expect('word').text)
    }
    expect('rbr')
    expr = { op: 'in', id, values }
  } else {
    throw new ShowIfSyntaxError('operador no soportado (solo ==, != e in)')
  }
  if (pos !== tokens.length) throw new ShowIfSyntaxError('sobran tokens al final')
  return expr
}

/**
 * Evalúa la expresión. `lookup(id)` devuelve el código de respuesta del nodo
 * o `undefined` si no fue respondido: en ese caso la condición es falsa.
 */
export function evaluateShowIf(expr: ShowIfExpr, lookup: (id: string) => string | undefined): boolean {
  const actual = lookup(expr.id)
  if (actual === undefined) return false
  switch (expr.op) {
    case '==':
      return actual === expr.value
    case '!=':
      return actual !== expr.value
    case 'in':
      return expr.values.includes(actual)
  }
}
