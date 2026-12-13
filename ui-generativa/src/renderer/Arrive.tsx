/**
 * Hace que un componente "caiga" en el hilo al montarse (altura + desplazamiento suave),
 * usando Collapse de Stageshow. Con reduced-motion aparece sin animación.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Collapse } from '../vendor/stageshow/Collapse'
import '../vendor/stageshow/Collapse.css'

export function Arrive({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setOpen(true))
    return () => cancelAnimationFrame(id)
  }, [])
  return (
    <Collapse open={open} reveal="drop" from="below">
      {children}
    </Collapse>
  )
}
