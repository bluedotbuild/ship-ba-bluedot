import { describe, expect, it } from 'vitest'
import { score } from '../../scripts/comprehension'

describe('score de comprensión', () => {
  it('aplica el criterio de 66,7% por pictograma e ignora filas sin codificar', () => {
    const csv = ['participant,locale,pictogram_id,concept,response_text,correct', 'P1,es-AR,a,x,,1', 'P2,es-AR,a,x,,1', 'P3,es-AR,a,x,,0', 'P1,es-AR,b,x,,1', 'P2,es-AR,b,x,,0', 'P3,es-AR,b,x,,0', 'P4,es-AR,b,x,,'].join('\n')
    const r = Object.fromEntries(score(csv).map((x) => [x.pictogram_id, x]))
    expect(r.a).toMatchObject({ n: 3, correct: 2, pass: true })
    expect(r.b).toMatchObject({ n: 3, correct: 1, pass: false })
  })
})
