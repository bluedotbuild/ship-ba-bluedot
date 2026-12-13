import { ChatShell } from './ChatShell'
import { Gallery } from './Gallery'

export function App() {
  // /?galeria muestra todos los componentes del catálogo a la vez (demo).
  return new URLSearchParams(window.location.search).has('galeria') ? <Gallery /> : <ChatShell />
}
