import { describe, expect, it } from 'vitest'
import { evaluateShowIf, parseShowIf, ShowIfSyntaxError } from './showIf'

describe('parseShowIf', () => {
  it('parsea ==, != e in', () => {
    expect(parseShowIf('w05_chronic_meds == yes')).toEqual({ op: '==', id: 'w05_chronic_meds', value: 'yes' })
    expect(parseShowIf('w03_weight != unsure')).toEqual({ op: '!=', id: 'w03_weight', value: 'unsure' })
    expect(parseShowIf('w06_hospitalizations in [birth_only, yes]')).toEqual({
      op: 'in',
      id: 'w06_hospitalizations',
      values: ['birth_only', 'yes'],
    })
    expect(parseShowIf('  a==b ')).toEqual({ op: '==', id: 'a', value: 'b' })
    expect(parseShowIf('a in [x]')).toEqual({ op: 'in', id: 'a', values: ['x'] })
  })

  it.each([
    '',
    'a',
    'a == ',
    'a === b',
    'a > b',
    'a == b && c == d',
    'a == b; alert(1)',
    'a in [b,',
    'a in b',
    'a in []',
    "a == 'b'",
    "constructor.constructor('x')()",
    'a == b c',
  ])('rechaza %j', (input) => {
    expect(() => parseShowIf(input)).toThrow(ShowIfSyntaxError)
  })
})

describe('evaluateShowIf', () => {
  const lookup = (m: Record<string, string>) => (id: string) => m[id]
  it('evalúa correctamente', () => {
    expect(evaluateShowIf(parseShowIf('a == yes'), lookup({ a: 'yes' }))).toBe(true)
    expect(evaluateShowIf(parseShowIf('a == yes'), lookup({ a: 'no' }))).toBe(false)
    expect(evaluateShowIf(parseShowIf('a != never'), lookup({ a: 'lt_3m' }))).toBe(true)
    expect(evaluateShowIf(parseShowIf('a != never'), lookup({ a: 'never' }))).toBe(false)
    expect(evaluateShowIf(parseShowIf('a in [x, y]'), lookup({ a: 'y' }))).toBe(true)
    expect(evaluateShowIf(parseShowIf('a in [x, y]'), lookup({ a: 'z' }))).toBe(false)
  })
  it('si el nodo referenciado no fue respondido, es falso (también con !=)', () => {
    expect(evaluateShowIf(parseShowIf('a != never'), lookup({}))).toBe(false)
  })
})
