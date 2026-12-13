/** Barra de navegación, cartel de DEMO y botón de emergencia (aviso estático, sin LLM). */
import { Siren, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '../components/ui/button'
import { cn } from '../lib/utils'
import { FOCUS } from '../components/catalogComponents'
import { APP } from '../uiStrings/appStrings'

export function TopBar({ current, children }: { current: 'onboarding' | 'chat' | 'gallery'; children?: ReactNode }) {
  const link = (href: string, label: string, active: boolean) => (
    <a href={href} aria-current={active ? 'page' : undefined} className={cn('rounded-md px-1 text-sm font-bold underline-offset-4 hover:underline', active ? 'text-amber-300' : 'text-white', FOCUS)}>
      {label}
    </a>
  )
  return (
    <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3 bg-ink px-3 py-2 text-white">
      {link('?', APP.navOnboarding, current === 'onboarding')}
      {link('?chat', APP.navChat, current === 'chat')}
      {link('?galeria', APP.navGallery, current === 'gallery')}
      <span className="ml-auto" />
      {children}
    </header>
  )
}

export function DemoFooter() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <footer className="sticky bottom-0 z-20 flex items-center gap-3 border-t border-line bg-paper/95 px-3 py-2 backdrop-blur">
        <p className="flex-1 text-sm text-ink-soft" role="note">
          {APP.demoBanner}
          <a href="https://healthicons.org" target="_blank" rel="noreferrer" className={cn('block text-xs underline-offset-2 hover:underline', FOCUS)}>
            {APP.credits}
          </a>
        </p>
        <Button type="button" size="touch-sm" onClick={() => setOpen(true)} className={cn('bg-alert text-white hover:bg-alert/90', FOCUS)}>
          <Siren />
          {APP.emergency}
        </Button>
      </footer>
      {open && (
        <div role="alertdialog" aria-modal="true" aria-labelledby="emg-t" aria-describedby="emg-b" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-4">
          <div className="w-full max-w-md rounded-[28px] bg-white p-6 shadow-xl">
            <h2 id="emg-t" className="text-2xl font-bold text-alert">
              {APP.emergencyTitle}
            </h2>
            <p id="emg-b" className="mt-3 text-xl leading-snug text-ink">
              {APP.emergencyBody}
            </p>
            <Button type="button" size="touch" autoFocus onClick={() => setOpen(false)} className={cn('mt-6 w-full', FOCUS)}>
              <X />
              {APP.close}
            </Button>
          </div>
        </div>
      )}
    </>
  )
}
