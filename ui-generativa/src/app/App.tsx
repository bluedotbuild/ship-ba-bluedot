import { ChatShell } from './ChatShell'
import { Gallery } from './Gallery'

export function App({ apiBase = '/api' }: { apiBase?: string } = {}) {
  // ?galeria muestra todos los componentes del catálogo a la vez (demo).
  return new URLSearchParams(window.location.search).has('galeria') ? <Gallery /> : <ChatShell apiBase={apiBase} />
}
