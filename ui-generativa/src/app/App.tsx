import { useState } from 'react'
import { FOCUS } from '../components/catalogComponents'
import type { LiteracyProfile } from '../contract/node'
import type { ChildProfile } from '../contract/profile'
import { DemoFooter, TopBar } from './AppChrome'
import { ChatShell } from './ChatShell'
import { Gallery } from './Gallery'
import { Onboarding } from './Onboarding'

/**
 * Rutas (sin router, con query string relativo: la app también se sirve bajo /ui en la web):
 *   ?           onboarding (preguntas base) -> resumen -> chat
 *   ?chat       chat conversacional
 *   ?galeria    todos los componentes del catálogo a la vez (demo)
 */
export function App({ apiBase = '/api' }: { apiBase?: string } = {}) {
  const q = new URLSearchParams(window.location.search)
  if (q.has('galeria')) return <Gallery />
  if (q.has('chat')) return <ChatShell apiBase={apiBase} />
  return <OnboardingPage apiBase={apiBase} />
}

function OnboardingPage({ apiBase }: { apiBase: string }) {
  const [profile, setProfile] = useState<LiteracyProfile>('low')
  // El perfil del niño vive solo en memoria: se pierde al recargar.
  const [child, setChild] = useState<ChildProfile | null>(null)
  if (child) return <ChatShell apiBase={apiBase} />
  const sel = `min-h-10 rounded-lg border border-white/30 bg-white/10 px-2 text-sm text-white ${FOCUS}`
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <TopBar current="onboarding">
        <select aria-label="Perfil" className={sel} value={profile} onChange={(e) => setProfile(e.target.value as LiteracyProfile)}>
          <option value="low">Alfab. baja</option>
          <option value="standard">Estándar</option>
        </select>
      </TopBar>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col px-3 py-4">
        <Onboarding profile={profile} onDone={setChild} />
      </main>
      <DemoFooter />
    </div>
  )
}
