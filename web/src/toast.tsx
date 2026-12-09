import { useEffect, useState } from 'react'

type Toast = { id: number; kind: 'ok' | 'err'; msg: string }
let nextId = 1

export const notify = (kind: 'ok' | 'err', msg: string) =>
  window.dispatchEvent(new CustomEvent('gym-toast', { detail: { kind, msg } }))

// Ejecuta una promesa mostrando un aviso de éxito o el error. Devuelve undefined si falló.
export async function run<T>(p: Promise<T>, okMsg?: string): Promise<T | undefined> {
  try {
    const r = await p
    if (okMsg) notify('ok', okMsg)
    return r
  } catch (e) {
    notify('err', (e as Error).message || 'Algo salió mal')
    return undefined
  }
}

export function Toaster() {
  const [list, setList] = useState<Toast[]>([])
  useEffect(() => {
    const h = (e: Event) => {
      const { kind, msg } = (e as CustomEvent).detail
      const id = nextId++
      setList((l) => [...l.slice(-3), { id, kind, msg }])
      setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), kind === 'err' ? 6000 : 3000)
    }
    window.addEventListener('gym-toast', h)
    return () => window.removeEventListener('gym-toast', h)
  }, [])
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={'toast ' + t.kind} onClick={() => setList((l) => l.filter((x) => x.id !== t.id))}>
          {t.kind === 'ok' ? '✓ ' : '⚠ '}{t.msg}
        </div>
      ))}
    </div>
  )
}

// El plan gratis de Render duerme el servidor: si una petición tarda, avisamos.
export function SlowServerBanner() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const h = (e: Event) => {
      const pending = (e as CustomEvent).detail as number
      clearTimeout(timer)
      if (pending > 0) timer = setTimeout(() => setSlow(true), 4000)
      else setSlow(false)
    }
    window.addEventListener('gym-net', h)
    return () => { window.removeEventListener('gym-net', h); clearTimeout(timer) }
  }, [])
  return slow ? <div className="banner" role="status">⏳ El servidor está despertando (plan gratuito), puede tardar hasta un minuto…</div> : null
}

export const Spinner = ({ label = 'Cargando…' }: { label?: string }) => (
  <p className="loading" role="status"><span className="spin" aria-hidden /> {label}</p>
)
