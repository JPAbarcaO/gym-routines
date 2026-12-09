import { useEffect, useState } from 'react'
import { api, CAT_ICON, CATS, type CalDay, type Category } from './api'
import { run, Spinner } from './toast'

const DAY_CATS: Category[] = ['UPPER', 'LOWER', 'FULL_BODY']
const fmt = (d: Date) => d.toLocaleDateString('en-CA')

/** Calendario mensual: cada día muestra el tipo entrenado (color + ícono) y su % de avance. Tocar un día lo abre en Rutinas. */
export function Calendar({ onPick }: { onPick: (day: string) => void }) {
  const [month, setMonth] = useState(() => fmt(new Date()).slice(0, 7))
  const [data, setData] = useState<CalDay[] | null>(null)
  useEffect(() => {
    let alive = true
    setData(null)
    run(api.calendar(month)).then((r) => { if (alive && r) setData(r) })
    return () => { alive = false }
  }, [month])
  const [y, m] = month.split('-').map(Number)
  const shift = (n: number) => { const d = new Date(y, m - 1 + n, 1); setMonth(fmt(d).slice(0, 7)) }
  const first = new Date(y, m - 1, 1)
  const offset = (first.getDay() + 6) % 7 // semana desde lunes
  const total = new Date(y, m, 0).getDate()
  const todayStr = fmt(new Date())
  const byDay = new Map((data ?? []).map((d) => [d.day, d]))
  const pctOf = (d?: CalDay) => (d && d.setsTarget ? Math.round((d.setsDone / d.setsTarget) * 100) : 0)
  const trained = (data ?? []).filter((d) => d.setsDone > 0).length
  const complete = (data ?? []).filter((d) => d.setsTarget > 0 && d.setsDone >= d.setsTarget).length
  const isCurrent = month === todayStr.slice(0, 7)
  return (
    <section className="card">
      <header>
        <button aria-label="Mes anterior" onClick={() => shift(-1)}>‹</button>
        <b className="title" style={{ textAlign: 'center', textTransform: 'capitalize' }}>{first.toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })}</b>
        <button aria-label="Mes siguiente" disabled={isCurrent} onClick={() => shift(1)}>›</button>
      </header>
      <div className="cal" role="grid" aria-label="Calendario de entrenamientos">
        {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d, i) => <div key={i} className="calh" role="columnheader">{d}</div>)}
        {Array.from({ length: offset }, (_, i) => <div key={'o' + i} />)}
        {Array.from({ length: total }, (_, i) => {
          const day = `${month}-${String(i + 1).padStart(2, '0')}`
          const d = byDay.get(day)
          const pct = pctOf(d)
          const future = day > todayStr
          const cat = d?.category
          return (
            <button key={day} role="gridcell" disabled={future} onClick={() => onPick(day)}
              className={'calday' + (cat ? ' cat-' + cat : '') + (day === todayStr ? ' today' : '') + (pct === 100 ? ' done' : '')}
              aria-label={`${i + 1}${cat ? `, ${CATS[cat]}, ${pct}% completado` : ', sin plan'}`}>
              <span className="n">{i + 1}</span>
              {cat && <span className="ic" aria-hidden>{CAT_ICON[cat]}</span>}
              {cat && <span className="pc">{pct}%</span>}
            </button>
          )
        })}
      </div>
      {data === null && <Spinner label="Cargando mes…" />}
      {data !== null && <p className="muted">{trained} {trained === 1 ? 'día entrenado' : 'días entrenados'} · {complete} {complete === 1 ? 'completo' : 'completos'}</p>}
      <div className="legend">
        {DAY_CATS.map((c) => <span key={c} className={'cat-' + c}><i className="sw" />{CAT_ICON[c]} {CATS[c]}</span>)}
      </div>
    </section>
  )
}
