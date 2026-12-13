/** Panel técnico de DEMO: cómo se generó la pantalla actual, en vivo. No es para usuarios finales. */
import type { Answer } from '../contract/node'
import type { ScreenData } from './messages'

export function DebugPanel({ screen, liveCount, answers }: { screen?: ScreenData; liveCount: number; answers: Answer[] }) {
  return (
    <aside className="border-t-2 border-slate-300 bg-slate-900 p-3 font-mono text-xs text-slate-100" aria-label="Detalle técnico">
      {!screen && <p>generando… componentes validados en vivo: {liveCount}</p>}
      {screen && (
        <>
          <p>
            <strong>generated_by:</strong> <span className="text-amber-300">{screen.spec.generated_by}</span> · <strong>modelo:</strong>{' '}
            {screen.model_id} · <strong>turno:</strong> {screen.latency_ms} ms
          </p>
          <p className="truncate">
            <strong>clave:</strong> {screen.key}
          </p>
          <table className="mt-2 w-full text-left">
            <thead>
              <tr>
                <th>ms</th>
                <th>qué</th>
                <th>ok</th>
                <th>detalle / reglas</th>
              </tr>
            </thead>
            <tbody>
              {screen.attempts.map((a, i) => (
                <tr key={i} className={a.ok ? 'text-emerald-300' : 'text-red-300'}>
                  <td>{a.at_ms}</td>
                  <td>{a.kind}</td>
                  <td>{a.ok ? '✓' : '✗'}</td>
                  <td>
                    {a.detail} {a.errors?.length ? `[${[...new Set(a.errors.map((e) => e.rule))].join(' ')}] ${a.errors[0]?.message ?? ''}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <details className="mt-2">
            <summary>spec (JSON)</summary>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap">{JSON.stringify(screen.spec, null, 2)}</pre>
          </details>
        </>
      )}
      <details className="mt-2">
        <summary>respuestas al árbol ({answers.length})</summary>
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap">{JSON.stringify(answers, null, 2)}</pre>
      </details>
    </aside>
  )
}
