import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, clearToken, getToken, CATS, CAT_ICON, type Category, type Exercise, type Metric, type Measurement, type Parsed, type Profile, type Routine } from './api'
import { notify, run, SlowServerBanner, Spinner, Toaster } from './toast'
import { Delta, LineChart, Ring, type Pt } from './charts'
import { Calendar } from './calendar'
import './index.css'

const num = (v: string) => (v === '' ? null : Number(v))
const fmt = (d: Date) => d.toLocaleDateString('en-CA') // YYYY-MM-DD en hora local
const today = () => fmt(new Date())
const shiftDay = (day: string, n: number) => { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return fmt(d) }
const dayLabel = (day: string) => new Date(day + 'T12:00:00').toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })

const ALL_CATS = Object.keys(CATS) as Category[]
/** Tipos de día de una rutina. El Core no es un día: se agrega dentro de cualquier rutina. */
const DAY_CATS: Category[] = ['UPPER', 'LOWER', 'FULL_BODY']
/** Categorías que puede tener un ejercicio según el día: el propio día + Core (full body admite todas). */
const exerciseCats = (day: Category, extra?: Category): Category[] => {
  const base: Category[] = day === 'FULL_BODY' ? ALL_CATS : [day, 'CORE']
  return [...new Set<Category>(extra ? [...base, extra] : base)]
}

function CatTag({ c }: { c: Category }) { return <span className={'tag ' + c}>{CAT_ICON[c]} {CATS[c]}</span> }

/** 90 → "1 min 30 s", 45 → "45 s", 1200 → "20 min". */
const fmtTime = (sec: number) => (sec < 60 ? `${sec} s` : `${Math.floor(sec / 60)} min${sec % 60 ? ` ${sec % 60} s` : ''}`)

const METRICS: Record<Metric, string> = { WEIGHT: 'Peso (kg)', TIME: 'Tiempo' }

/** Campo de tiempo: número + unidad (seg/min). Entrega segundos al salir del campo o cambiar la unidad. */
function TimeInput({ value, onCommit, label, disabled }: { value: number | null; onCommit: (sec: number | null) => void; label: string; disabled?: boolean }) {
  const unitFor = (v: number | null) => (v && v >= 60 && v % 60 === 0 ? 'min' : 'seg')
  const show = (v: number | null, u: string) => (v == null ? '' : String(u === 'min' ? +(v / 60).toFixed(2) : v))
  const [unit, setUnit] = useState(unitFor(value))
  const [txt, setTxt] = useState(show(value, unit))
  useEffect(() => { const u = unitFor(value); setUnit(u); setTxt(show(value, u)) }, [value])
  const commit = (t: string, u: string) => {
    const n = t === '' ? null : Number(t)
    if (n !== null && !(n > 0)) { setTxt(show(value, unit)); return }
    const sec = n === null ? null : Math.min(86400, Math.round(u === 'min' ? n * 60 : n))
    if (sec !== value) onCommit(sec)
  }
  return (
    <span className="time">
      <input type="number" min={0} step="any" inputMode="decimal" placeholder="0" value={txt} disabled={disabled} aria-label={label}
        onChange={(e) => setTxt(e.target.value)} onBlur={() => commit(txt, unit)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      <select aria-label="Unidad de tiempo" value={unit} disabled={disabled} onChange={(e) => { setUnit(e.target.value); commit(txt, e.target.value) }}>
        <option value="seg">seg</option><option value="min">min</option>
      </select>
    </span>
  )
}

type ExPatch = Partial<Exercise> & { id: number }
type SetPatch = { setsDone?: number; setsTarget?: number; weightKg?: number | null; durationSec?: number | null }

/** Avance = series hechas / series objetivo del día (se actualiza al marcar cada checkbox). */
const progressOf = (exs: Exercise[]) => {
  const done = exs.reduce((a, e) => a + Math.min(e.progress?.setsDone ?? 0, e.progress?.setsTarget ?? e.sets), 0)
  const total = exs.reduce((a, e) => a + (e.progress?.setsTarget ?? e.sets), 0)
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 }
}

function ProgressBar({ exs, label }: { exs: Exercise[]; label: string }) {
  const { done, total, pct } = progressOf(exs)
  if (!total) return null
  return (
    <div className="pbar" title={`${done} de ${total} series`}>
      <div className="pbar-head"><span>{label}</span><b>{pct}%</b></div>
      <div className="pbar-track" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={'pbar-fill' + (pct === 100 ? ' full' : '')} style={{ width: pct + '%' }} />
      </div>
      <div className="muted">{done}/{total} series{pct === 100 && ' · ¡rutina completa! 🎉'}</div>
    </div>
  )
}

/** Botón que se deshabilita mientras su acción está en curso (evita doble envío). */
function DayRing({ exs, label }: { exs: Exercise[]; label: string }) {
  const { done, total, pct } = progressOf(exs)
  if (!total) return null
  return <Ring pct={pct} label={label} sub={`${done}/${total} series${pct === 100 ? ' · ¡día completo! 🎉' : ''}`} />
}

function Btn({ onClick, children, ...rest }: { onClick: () => Promise<unknown> | void } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  const [busy, setBusy] = useState(false)
  return (
    <button {...rest} disabled={busy || rest.disabled} aria-busy={busy} onClick={async () => { setBusy(true); try { await onClick() } finally { setBusy(false) } }}>
      {busy ? <span className="spin" aria-hidden /> : children}
    </button>
  )
}

function MetricSelect({ value, onChange }: { value: Metric; onChange: (m: Metric) => void }) {
  return (
    <select aria-label="Medida del ejercicio" value={value} onChange={(e) => onChange(e.target.value as Metric)}>
      {(Object.keys(METRICS) as Metric[]).map((m) => <option key={m} value={m}>{METRICS[m]}</option>)}
    </select>
  )
}

function CatSelect({ value, onChange, label = 'Categoría', options = ALL_CATS }: { value: Category; onChange: (c: Category) => void; label?: string; options?: Category[] }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as Category)}>
      {options.map((k) => <option key={k} value={k}>{CATS[k]}</option>)}
    </select>
  )
}

/**
 * Un checkbox por serie del día + botón "+" para sumar una serie extra + peso usado.
 * Guardado asíncrono: la pantalla cambia al instante (optimista) y los cambios se envían en
 * segundo plano, uno a la vez y agrupados (gana el último estado). Si falla, vuelve al último
 * estado confirmado por el servidor y avisa.
 */
function SetChecks({ ex, day, onUpdate }: { ex: Exercise; day: string; onUpdate: (e: ExPatch) => void }) {
  const p = ex.progress ?? { day, setsDone: 0, setsTarget: ex.sets, weightKg: ex.weightKg, durationSec: ex.durationSec, skipped: false }
  const [kg, setKg] = useState(p.weightKg?.toString() ?? '')
  useEffect(() => { setKg(p.weightKg?.toString() ?? '') }, [p.weightKg, day])

  const wanted = useRef<SetPatch>({})
  const running = useRef(false)
  const confirmed = useRef(ex)
  useEffect(() => { if (!running.current) confirmed.current = ex }, [ex])

  const flush = async () => {
    if (running.current) return
    running.current = true
    try {
      while (Object.keys(wanted.current).length) {
        const batch = wanted.current
        wanted.current = {}
        const before = confirmed.current
        const r = await run(api.progress(ex.id, { day, ...batch }))
        if (!r) { // falló: descartar lo pendiente y volver a lo confirmado
          wanted.current = {}
          onUpdate({ id: ex.id, progress: before.progress, timesDone: before.timesDone })
          return
        }
        confirmed.current = { ...before, ...r }
        if (r.progress && r.progress.setsDone >= r.progress.setsTarget && !(before.progress && before.progress.setsDone >= before.progress.setsTarget))
          notify('ok', `¡${ex.name} completado! 💪`)
      }
      onUpdate({ id: ex.id, timesDone: confirmed.current.timesDone }) // sin pisar lo que el usuario marcó mientras tanto
    } finally {
      running.current = false
    }
  }

  const update = (patch: SetPatch) => {
    const target = patch.setsTarget ?? p.setsTarget
    onUpdate({ id: ex.id, progress: { day, setsDone: Math.min(patch.setsDone ?? p.setsDone, target), setsTarget: target, weightKg: patch.weightKg !== undefined ? patch.weightKg : p.weightKg, durationSec: patch.durationSec !== undefined ? patch.durationSec : p.durationSec, skipped: p.skipped } })
    wanted.current = { ...wanted.current, ...patch }
    void flush()
  }

  const complete = p.setsDone >= p.setsTarget
  return (
    <div className={'sets' + (complete ? ' complete' : '')}>
      {Array.from({ length: p.setsTarget }, (_, i) => (
        <label key={i} className="setbox" title={`Serie ${i + 1}`}>
          <input type="checkbox" checked={i < p.setsDone} aria-label={`Serie ${i + 1} de ${p.setsTarget}`}
            onChange={(e) => update({ setsDone: e.target.checked ? i + 1 : i })} />
        </label>
      ))}
      <button className="plus" disabled={p.setsTarget >= 50} aria-label="Agregar una serie" title="Agregar una serie" onClick={() => update({ setsTarget: p.setsTarget + 1 })}>+</button>
      <span className="muted">{p.setsDone}/{p.setsTarget} series{complete && ' ✓'}</span>
      {ex.metric === 'TIME'
        ? <span className="kg"><TimeInput value={p.durationSec} label={`Tiempo por serie en ${ex.name}`} onCommit={(v) => update({ durationSec: v })} /><span className="muted">/serie</span></span>
        : (
          <label className="kg">
            <input type="number" min={0} max={1000} step="0.5" inputMode="decimal" placeholder="0" value={kg}
              aria-label={`Peso usado en ${ex.name} (kg)`}
              onChange={(e) => setKg(e.target.value)}
              onBlur={() => { const v = kg === '' ? null : Number(kg); if (v !== p.weightKg && (v === null || (v >= 0 && v <= 1000))) update({ weightKg: v }) }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            <span className="muted">kg</span>
          </label>
        )}
    </div>
  )
}

type Select = { on: boolean; ids: Set<number>; toggle: (id: number) => void }

/** Historial de un ejercicio: progresión del peso (o del tiempo) por día. Se carga al abrirlo. */
function ExerciseChart({ ex }: { ex: Exercise }) {
  const [pts, setPts] = useState<Pt[] | null>(null)
  useEffect(() => {
    let alive = true
    run(api.exerciseLogs(ex.id)).then((logs) => {
      if (!alive || !logs) return
      const time = ex.metric === 'TIME'
      setPts([...logs].reverse().filter((l) => !l.skipped && (time ? l.durationSec : l.weightKg) != null).map((l) => ({ x: l.day.slice(0, 10), y: (time ? l.durationSec : l.weightKg)! })))
    })
    return () => { alive = false }
  }, [ex.id, ex.metric])
  if (pts === null) return <Spinner label="Cargando historial…" />
  if (pts.length < 2) return <p className="muted small">Aún no hay suficientes registros: se necesitan al menos 2 días con {ex.metric === 'TIME' ? 'tiempo' : 'peso'} anotado.</p>
  return <LineChart points={pts} unit={ex.metric === 'TIME' ? 's' : 'kg'} decimals={ex.metric === 'TIME' ? 0 : 1} label={`Progresión de ${ex.name}`} />
}

function ExerciseRow({ ex, day, routineCat, select, onUpdate, reload }: { ex: Exercise; day: string; routineCat: Category; select?: Select; onUpdate: (e: ExPatch) => void; reload: () => void }) {
  const [edit, setEdit] = useState(false)
  const [chart, setChart] = useState(false)
  const [f, setF] = useState(ex)
  if (select?.on)
    return (
      <label className={'ex pick' + (select.ids.has(ex.id) ? ' picked' : '')}>
        <input type="checkbox" checked={select.ids.has(ex.id)} onChange={() => select.toggle(ex.id)} aria-label={`Seleccionar ${ex.name}`} />
        <span className="grow"><b>{ex.name}</b> <CatTag c={ex.category} />
          <span className="muted"> · {ex.metric === 'TIME' ? `${ex.sets} × ${fmtTime(ex.durationSec ?? 0)}` : `${ex.sets}×${ex.reps}`}</span></span>
      </label>
    )
  if (!edit)
    return (
      <div className="ex">
        <div className="grow">
          <b>{ex.name}</b> <CatTag c={ex.category} />
          <div className="muted">{ex.metric === 'TIME' ? `${ex.sets} × ${fmtTime(ex.durationSec ?? 0)}` : `${ex.sets}×${ex.reps}`}{ex.metric === 'WEIGHT' && ex.weightKg != null && ` · ${ex.weightKg} kg`} · realizado {ex.timesDone} {ex.timesDone === 1 ? 'vez' : 'veces'}{ex.notes && ` · ${ex.notes}`}</div>
          <SetChecks ex={ex} day={day} onUpdate={onUpdate} />
          {chart && <ExerciseChart ex={ex} />}
        </div>
        <button aria-label="Ver progresión" aria-pressed={chart} className={chart ? 'on' : ''} onClick={() => setChart((c) => !c)}>📈</button>
        <button aria-label="Editar ejercicio" onClick={() => { setF(ex); setEdit(true) }}>✎</button>
        <Btn className="danger" aria-label="Eliminar ejercicio" onClick={async () => { if (confirm(`¿Eliminar "${ex.name}"?`) && await run(api.delExercise(ex.id), 'Ejercicio eliminado') !== undefined) reload() }}>🗑</Btn>
      </div>
    )
  return (
    <div className="ex form">
      <input aria-label="Nombre" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Nombre" />
      <CatSelect value={f.category} options={exerciseCats(routineCat, ex.category)} onChange={(category) => setF({ ...f, category })} />
      <input aria-label="Series" type="number" min={1} value={f.sets} onChange={(e) => setF({ ...f, sets: +e.target.value })} title="Series" />
      <MetricSelect value={f.metric} onChange={(metric) => setF({ ...f, metric, durationSec: metric === 'TIME' ? f.durationSec ?? 30 : f.durationSec })} />
      {f.metric === 'TIME'
        ? <TimeInput value={f.durationSec} label="Tiempo por serie" onCommit={(durationSec) => setF({ ...f, durationSec })} />
        : <>
            <input aria-label="Repeticiones" type="number" min={1} value={f.reps} onChange={(e) => setF({ ...f, reps: +e.target.value })} title="Reps" />
            <input aria-label="Peso en kg" type="number" min={0} step="0.5" value={f.weightKg ?? ''} onChange={(e) => setF({ ...f, weightKg: num(e.target.value) })} placeholder="kg" />
          </>}
      <input aria-label="Notas" value={f.notes ?? ''} onChange={(e) => setF({ ...f, notes: e.target.value || null })} placeholder="Notas" />
      <Btn className="ok" disabled={!f.name.trim() || f.sets < 1 || (f.metric === 'WEIGHT' ? f.reps < 1 : !f.durationSec)} onClick={async () => {
        const time = f.metric === 'TIME'
        const r = await run(api.editExercise(ex.id, { name: f.name, category: f.category, sets: f.sets, metric: f.metric, reps: time ? 1 : f.reps, weightKg: time ? null : f.weightKg, durationSec: time ? f.durationSec : null, notes: f.notes }), 'Ejercicio guardado')
        if (r) { setEdit(false); reload() }
      }}>Guardar</Btn>
      <button onClick={() => setEdit(false)}>Cancelar</button>
    </div>
  )
}

function AddExercise({ routineId, routineCat, reload }: { routineId: number; routineCat: Category; reload: () => void }) {
  const [f, setF] = useState<{ name: string; category: Category; sets: number; reps: number; weightKg: string; metric: Metric; durationSec: number | null }>({ name: '', category: routineCat, sets: 3, reps: 10, weightKg: '', metric: 'WEIGHT', durationSec: null })
  return (
    <form className="ex form" onSubmit={(e) => e.preventDefault()}>
      <input aria-label="Nuevo ejercicio" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Nuevo ejercicio" />
      <CatSelect value={f.category} options={exerciseCats(routineCat)} onChange={(category) => setF({ ...f, category })} />
      <input aria-label="Series" type="number" min={1} value={f.sets} onChange={(e) => setF({ ...f, sets: +e.target.value })} title="Series" />
      <MetricSelect value={f.metric} onChange={(metric) => setF({ ...f, metric, durationSec: metric === 'TIME' ? f.durationSec ?? 30 : f.durationSec })} />
      {f.metric === 'TIME'
        ? <TimeInput value={f.durationSec} label="Tiempo por serie" onCommit={(durationSec) => setF({ ...f, durationSec })} />
        : <>
            <input aria-label="Repeticiones" type="number" min={1} value={f.reps} onChange={(e) => setF({ ...f, reps: +e.target.value })} title="Reps" />
            <input aria-label="Peso en kg" type="number" min={0} step="0.5" value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} placeholder="kg" />
          </>}
      <Btn className="ok" type="submit" disabled={!f.name.trim() || f.sets < 1 || (f.metric === 'WEIGHT' ? f.reps < 1 : !f.durationSec)} onClick={async () => {
        const time = f.metric === 'TIME'
        const r = await run(api.addExercise(routineId, { name: f.name, category: f.category, sets: f.sets, metric: f.metric, reps: time ? 1 : f.reps, weightKg: time ? null : num(f.weightKg), durationSec: time ? f.durationSec : null }), 'Ejercicio agregado')
        if (r) { setF({ ...f, name: '' }); reload() }
      }}>+ Agregar</Btn>
    </form>
  )
}

function RoutineCard({ r, day, coreLibrary, select, onUpdate, reload }: { r: Routine; day: string; coreLibrary: Exercise[]; select?: Select; onUpdate: (e: ExPatch) => void; reload: () => void }) {
  const main = r.exercises.filter((e) => e.category !== 'CORE')
  const core = r.exercises.filter((e) => e.category === 'CORE')
  const row = (e: Exercise) => <ExerciseRow key={e.id} ex={e} day={day} routineCat={r.category} select={select} onUpdate={onUpdate} reload={reload} />
  // Core ya guardado en otras rutinas y que esta todavía no tiene (se puede repetir en cualquier día).
  const addable = coreLibrary.filter((c) => !core.some((x) => x.name.toLowerCase() === c.name.toLowerCase()))
  return (
    <section className={'card cat-' + r.category}>
      <header>
        <input aria-label="Nombre de la rutina" className="title" defaultValue={r.name} onBlur={async (e) => {
          const name = e.target.value.trim()
          if (!name) { e.target.value = r.name; return }
          if (name !== r.name && await run(api.editRoutine(r.id, { name }), 'Rutina renombrada') !== undefined) reload()
        }} />
        <CatSelect label="Tipo de día" options={DAY_CATS} value={r.category} onChange={async (category) => { if (await run(api.editRoutine(r.id, { category })) !== undefined) reload() }} />
        <Btn className="danger" aria-label="Eliminar rutina" onClick={async () => { if (confirm(`¿Eliminar la rutina "${r.name}" completa?`) && await run(api.delRoutine(r.id), 'Rutina eliminada') !== undefined) reload() }}>🗑</Btn>
      </header>
      <ProgressBar exs={r.exercises} label="Avance de la rutina" />
      {r.exercises.length === 0 && <p className="muted">Sin ejercicios en esta vista. Agrega uno abajo.</p>}
      {main.map(row)}
      {core.length > 0 && <div className="subhead">Core</div>}
      {core.map(row)}
      {!select?.on && <AddExercise routineId={r.id} routineCat={r.category} reload={reload} />}
      {!select?.on && addable.length > 0 && (
        <select className="corepick" aria-label="Agregar un ejercicio de core ya usado" value="" onChange={async (e) => {
          const c = addable.find((x) => String(x.id) === e.target.value)
          if (!c) return
          const ok = await run(api.addExercise(r.id, { name: c.name, category: 'CORE', sets: c.sets, reps: c.reps, weightKg: c.weightKg, metric: c.metric, durationSec: c.durationSec, notes: c.notes }), `Core "${c.name}" agregado`)
          if (ok) reload()
        }}>
          <option value="">+ Agregar core ya usado…</option>
          {addable.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.metric === 'TIME' ? `${c.sets} × ${fmtTime(c.durationSec ?? 0)}` : `${c.sets}×${c.reps}`})</option>)}
        </select>
      )}
    </section>
  )
}

/** Tipo de día según los ejercicios (el core no cuenta): solo superior → UPPER, solo inferior → LOWER, mezcla → FULL_BODY. */
function inferDay(cats: Category[]): Category {
  const set = new Set(cats.filter((c) => c !== 'CORE'))
  return set.size === 1 && !set.has('FULL_BODY') ? [...set][0] : 'FULL_BODY'
}

function PhotoImport({ reload }: { reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const upd = (i: number, patch: object) => setParsed((p) => p && { ...p, exercises: p.exercises.map((e, j) => (j === i ? { ...e, ...patch } : e)) })
  return (
    <section className="card">
      <header><b>📷 Importar rutina desde foto manuscrita</b></header>
      <input type="file" accept="image/*" aria-label="Foto de la rutina" disabled={busy} onChange={async (e) => {
        const file = e.target.files?.[0]; e.target.value = ''
        if (!file) return
        if (file.size > 10 * 1024 * 1024) { notify('err', 'La imagen supera 10 MB'); return }
        setBusy(true); setParsed(null)
        const r = await run(api.fromImage(file))
        setBusy(false)
        if (r) { setParsed({ ...r, exercises: r.exercises.map((x) => (x.metric === 'TIME' ? { ...x, durationSec: x.durationSec || 30, reps: 1, weightKg: null } : { ...x, metric: 'WEIGHT', durationSec: null })) }); notify('ok', `Se leyeron ${r.exercises.length} ejercicios. Revísalos antes de guardar`) }
      }} />
      {busy && <Spinner label="Leyendo la imagen con IA…" />}
      {parsed && (
        <>
          <p className="muted">Revisa y corrige antes de guardar:</p>
          <input aria-label="Nombre de la rutina" className="title" value={parsed.routineName} onChange={(e) => setParsed({ ...parsed, routineName: e.target.value })} />
          {parsed.exercises.map((x, i) => (
            <div className="ex form" key={i}>
              <input aria-label="Nombre" value={x.name} onChange={(e) => upd(i, { name: e.target.value })} />
              <CatSelect value={x.category} onChange={(category) => upd(i, { category })} />
              <input aria-label="Series" type="number" min={1} value={x.sets} onChange={(e) => upd(i, { sets: +e.target.value })} />
              <MetricSelect value={x.metric ?? 'WEIGHT'} onChange={(metric) => upd(i, { metric, durationSec: metric === 'TIME' ? x.durationSec ?? 30 : null })} />
              {x.metric === 'TIME'
                ? <TimeInput value={x.durationSec} label="Tiempo por serie" onCommit={(durationSec) => upd(i, { durationSec })} />
                : <>
                    <input aria-label="Repeticiones" type="number" min={1} value={x.reps} onChange={(e) => upd(i, { reps: +e.target.value })} />
                    <input aria-label="Peso en kg" type="number" value={x.weightKg ?? ''} onChange={(e) => upd(i, { weightKg: num(e.target.value) })} placeholder="kg" />
                  </>}
              <button aria-label="Quitar ejercicio" className="danger" onClick={() => setParsed({ ...parsed, exercises: parsed.exercises.filter((_, j) => j !== i) })}>🗑</button>
            </div>
          ))}
          <Btn className="ok" disabled={!parsed.exercises.length} onClick={async () => {
            const r = await run(api.addRoutine({ name: parsed.routineName || 'Rutina', category: inferDay(parsed.exercises.map((x) => x.category)), exercises: parsed.exercises }), 'Rutina guardada')
            if (r) { setParsed(null); reload() }
          }}>Guardar rutina</Btn>
        </>
      )}
    </section>
  )
}

function Routines({ day, setDay }: { day: string; setDay: (d: string) => void }) {
  const [rs, setRs] = useState<Routine[] | null>(null)
  const [plan, setPlan] = useState<Category | null | undefined>(undefined) // undefined = cargando
  const [manage, setManage] = useState(false) // vista para crear/editar todas las rutinas
  const [name, setName] = useState('')
  const [newCat, setNewCat] = useState<Category>('UPPER')
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const load = useCallback(async () => {
    const r = await run(api.routines(day))
    if (r) setRs(r)
  }, [day])
  useEffect(() => { setRs(null); setSelecting(false); setPicked(new Set()); load() }, [load])
  useEffect(() => {
    let alive = true
    setPlan(undefined)
    run(api.dayPlan(day)).then((p) => { if (alive && p) { setPlan(p.category); if (p.category) setNewCat(p.category) } })
    return () => { alive = false }
  }, [day])
  const choosePlan = async (c: Category) => {
    const next = plan === c ? null : c // tocar de nuevo la elegida la quita
    const prev = plan
    setPlan(next); setManage(false)
    if (next) setNewCat(next)
    const r = await run(api.setDayPlan(day, next))
    if (!r) setPlan(prev)
  }
  const patch = (u: ExPatch) => u.progress && u.progress.day !== day ? undefined : setRs((cur) => cur && cur.map((r) => ({ ...r, exercises: r.exercises.map((e) => (e.id === u.id ? { ...e, ...u } : e)) })))
  // En la vista diaria se ocultan los ejercicios quitados de ese día.
  const planRoutines = (rs ?? []).filter((r) => r.category === plan)
  const removed = planRoutines.flatMap((r) => r.exercises).filter((e) => e.progress?.skipped)
  const shown = (manage ? rs ?? [] : planRoutines).map((r) => (manage ? r : { ...r, exercises: r.exercises.filter((e) => !e.progress?.skipped) }))
  const visibleIds = shown.flatMap((r) => r.exercises.map((e) => e.id))
  const select: Select = { on: selecting && !manage, ids: picked, toggle: (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n }) }
  const endSelect = () => { setSelecting(false); setPicked(new Set()) }
  const bulk = async (kind: 'skip' | 'delete') => {
    const ids = [...picked]
    if (kind === 'delete' && !confirm(`¿Eliminar DEFINITIVAMENTE ${ids.length} ejercicio(s)? Se borran de la rutina y de todos los días.`)) return
    const r = await run(kind === 'skip' ? api.skipExercises(day, ids, true) : api.delExercises(ids), kind === 'skip' ? `${ids.length} ejercicio(s) quitado(s) de este día` : `${ids.length} ejercicio(s) eliminado(s)`)
    if (r) { endSelect(); load() }
  }
  // Core usados en cualquier rutina, sin repetir nombre, para reutilizarlos en otras.
  const coreLibrary = [...new Map((rs ?? []).flatMap((r) => r.exercises).filter((e) => e.category === 'CORE').map((e) => [e.name.toLowerCase(), e])).values()]
  const groups = DAY_CATS.map((c) => ({ cat: c, items: shown.filter((r) => r.category === c) })).filter((g) => g.items.length)
  const card = (r: Routine) => <RoutineCard key={r.id} r={r} day={day} coreLibrary={coreLibrary} select={select} onUpdate={patch} reload={load} />
  return (
    <>
      <div className="daybar">
        <button aria-label="Día anterior" onClick={() => setDay(shiftDay(day, -1))}>‹</button>
        <input type="date" aria-label="Día de la rutina" value={day} max={today()} onChange={(e) => e.target.value && setDay(e.target.value)} />
        <button aria-label="Día siguiente" disabled={day >= today()} onClick={() => setDay(shiftDay(day, 1))}>›</button>
        {day !== today() && <button onClick={() => setDay(today())}>Hoy</button>}
        <span className="muted grow">{day === today() ? 'Hoy · ' : ''}{dayLabel(day)}</span>
      </div>
      <div className="plan">
        <div className="muted">¿Qué entrenas este día?</div>
        <div className="chips" role="radiogroup" aria-label="Rutina del día">
          {DAY_CATS.map((c) => (
            <button key={c} role="radio" aria-checked={plan === c} disabled={plan === undefined} className={'cat-' + c + (plan === c && !manage ? ' on' : '')} onClick={() => choosePlan(c)}>{CAT_ICON[c]} {CATS[c]}</button>
          ))}
          <button className={manage ? 'on' : ''} aria-pressed={manage} onClick={() => setManage((m) => !m)}>⚙ Gestionar rutinas</button>
        </div>
        {plan && !manage && <div className="muted small">Toca otra vez {CATS[plan]} para quitarla de este día.</div>}
      </div>
      {manage && (
        <>
          <PhotoImport reload={load} />
          <form className="ex form" onSubmit={(e) => e.preventDefault()}>
            <input aria-label="Nueva rutina" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nueva rutina (ej. Día 1 pecho)" />
            <CatSelect label="Tipo de día de la nueva rutina" options={DAY_CATS} value={newCat} onChange={setNewCat} />
            <Btn className="ok" type="submit" disabled={!name.trim()} onClick={async () => {
              const r = await run(api.addRoutine({ name: name.trim(), category: newCat }), 'Rutina creada')
              if (r) { setName(''); load() }
            }}>+ Rutina</Btn>
          </form>
        </>
      )}
      {rs === null || plan === undefined ? <Spinner label="Cargando rutinas…" />
        : !manage && plan === null ? <p className="muted empty">Elige arriba qué entrenas este día: Superior, Inferior o Full body.</p>
        : shown.length === 0 ? (
          <p className="muted empty">{manage ? 'Aún no tienes rutinas. Crea una arriba o importa una foto.' : <>No tienes rutinas de {CATS[plan!]}. <button onClick={() => setManage(true)}>Crear una</button></>}</p>
        ) : (
          <>
            {!manage && (
              <section className="card">
                <DayRing exs={shown.flatMap((r) => r.exercises)} label={`Avance · ${CATS[plan!]}`} />
                <div className="toolbar">
                  {!selecting
                    ? <button disabled={visibleIds.length === 0} onClick={() => setSelecting(true)}>☑ Seleccionar ejercicios</button>
                    : <><b>{picked.size} seleccionado(s)</b>
                        <button onClick={() => setPicked(new Set(picked.size === visibleIds.length ? [] : visibleIds))}>{picked.size === visibleIds.length ? 'Ninguno' : 'Todos'}</button>
                        <button onClick={endSelect}>Cancelar</button></>}
                  {removed.length > 0 && !selecting && (
                    <Btn onClick={async () => { const r = await run(api.skipExercises(day, removed.map((e) => e.id), false), 'Ejercicios restaurados'); if (r) load() }}>↺ Restaurar {removed.length} quitado(s)</Btn>
                  )}
                </div>
              </section>
            )}
            {manage ? groups.map((g) => <div key={g.cat}><h2 className="daytitle"><CatTag c={g.cat} /></h2>{g.items.map(card)}</div>) : shown.map(card)}
          </>
        )}
      {select.on && picked.size > 0 && (
        <div className="actionbar" role="region" aria-label="Acciones sobre la selección">
          <Btn className="ok" onClick={() => bulk('skip')}>Quitar de este día ({picked.size})</Btn>
          <Btn className="danger" onClick={() => bulk('delete')}>Eliminar definitivamente</Btn>
        </div>
      )}
    </>
  )
}

const MAIN = [
  ['heightCm', 'Altura (cm)'], ['weightKg', 'Peso (kg)'],
  ['bicepsMm', 'Pliegue bicipital (mm)'], ['tricepsMm', 'Pliegue tricipital (mm)'],
  ['subscapularMm', 'Pliegue subescapular (mm)'], ['suprailiacMm', 'Pliegue suprailíaco (mm)'],
] as const
const OPTIONAL = [
  ['neckCm', 'Cuello'], ['waistCm', 'Cintura (ombligo)'], ['hipCm', 'Cadera'], ['chestCm', 'Pecho'], ['armCm', 'Brazo'], ['thighCm', 'Muslo'],
] as const
const METHOD = { DURNIN: 'Durnin-Womersley', NAVY: 'Navy' }

function Body() {
  const [list, setList] = useState<Measurement[] | null>(null)
  const [profile, setProfile] = useState<Profile>()
  const blank = { date: today(), heightCm: '', weightKg: '', neckCm: '', waistCm: '', hipCm: '', chestCm: '', armCm: '', thighCm: '', bicepsMm: '', tricepsMm: '', subscapularMm: '', suprailiacMm: '' }
  const [f, setF] = useState<Record<string, string>>(blank)
  const [editId, setEditId] = useState<number>()
  const load = useCallback(async () => { const r = await run(api.measurements()); if (r) setList(r) }, [])
  useEffect(() => { load(); run(api.profile()).then(setProfile) }, [load])
  const save = async () => {
    if (!f.heightCm || !f.weightKg) { notify('err', 'Altura y peso son obligatorios'); return }
    const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, k === 'date' ? v : num(v)]))
    const r = await run(api.saveMeasurement(body, editId), editId ? 'Medición actualizada' : 'Medición guardada')
    if (!r) return
    if (r.bodyFatPct == null) notify('err', 'No se pudo calcular el % de grasa: faltan los 4 pliegues o tu fecha de nacimiento')
    else notify('ok', `% de grasa: ${r.bodyFatPct}% (${METHOD[r.bodyFatMethod!]})`)
    setF(blank); setEditId(undefined); load()
  }
  const saveProfile = async (p: Partial<Profile>) => { const r = await run(api.setProfile(p), 'Perfil actualizado'); if (r) setProfile(r) }
  const last = list?.[list.length - 1]
  const prev = list && list.length > 1 ? list[list.length - 2] : undefined
  const wPts: Pt[] = (list ?? []).map((m) => ({ x: m.date.slice(0, 10), y: m.weightKg }))
  const fPts: Pt[] = (list ?? []).filter((m) => m.bodyFatPct != null).map((m) => ({ x: m.date.slice(0, 10), y: m.bodyFatPct! }))
  return (
    <>
      <section className="card">
        <header><b>Perfil (para calcular % de grasa)</b></header>
        {!profile ? <Spinner label="Cargando perfil…" /> : (
          <>
            <div className="grid">
              <label>Sexo
                <select value={profile.sex} onChange={(e) => saveProfile({ sex: e.target.value as Profile['sex'] })}>
                  <option value="MALE">Hombre</option><option value="FEMALE">Mujer</option>
                </select>
              </label>
              <label>Fecha de nacimiento
                <input type="date" max={today()} value={profile.birthDate?.slice(0, 10) ?? ''} onChange={(e) => saveProfile({ birthDate: e.target.value || null })} />
              </label>
            </div>
            <p className="muted">% grasa por los 4 pliegues (Durnin-Womersley) → necesita fecha de nacimiento. Si no hay pliegues, usa circunferencias (Navy US).</p>
            {!profile.birthDate && <p className="error">Falta tu fecha de nacimiento: sin ella no se calcula con pliegues.</p>}
          </>
        )}
      </section>
      {last && (
        <div className="stats">
          <div><span>Peso</span><b>{last.weightKg} kg</b><Delta now={last.weightKg} prev={prev?.weightKg} unit="kg" /></div>
          <div><span>% grasa{last.bodyFatMethod && ` · ${METHOD[last.bodyFatMethod]}`}</span><b>{last.bodyFatPct ?? '—'}{last.bodyFatPct != null && '%'}</b><Delta now={last.bodyFatPct} prev={prev?.bodyFatPct} unit="%" /></div>
          <div><span>Último</span><b>{new Date(last.date).toLocaleDateString()}</b></div>
        </div>
      )}
      {(wPts.length > 1 || fPts.length > 1) && (
        <section className="card">
          <header><b>Evolución</b></header>
          {wPts.length > 1 && <LineChart points={wPts} unit="kg" label="Peso" />}
          {fPts.length > 1 && <LineChart points={fPts} unit="%" label="% de grasa" />}
        </section>
      )}
      <section className="card">
        <header><b>{editId ? 'Editar medición' : 'Nueva medición'}</b></header>
        <div className="grid">
          <label>Fecha<input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          {MAIN.map(([k, l]) => <label key={k}>{l}<input type="number" min={0} step="0.1" inputMode="decimal" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
        </div>
        <details style={{ marginBottom: 8 }}>
          <summary className="muted">Circunferencias (opcional)</summary>
          <div className="grid" style={{ marginTop: 8 }}>
            {OPTIONAL.map(([k, l]) => <label key={k}>{l} (cm)<input type="number" min={0} step="0.1" inputMode="decimal" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
          </div>
        </details>
        <Btn className="ok" onClick={save}>{editId ? 'Actualizar' : 'Guardar'}</Btn>
        {editId && <button onClick={() => { setEditId(undefined); setF(blank) }}>Cancelar</button>}
      </section>
      <section className="card">
        <header><b>Historial</b></header>
        {list === null ? <Spinner label="Cargando historial…" /> : list.length === 0 ? <p className="muted empty">Aún no hay mediciones.</p> : list.map((m, i) => ({ m, p: list[i - 1] })).reverse().map(({ m, p }) => (
          <div className="ex" key={m.id}>
            <div className="grow">
              <b>{new Date(m.date).toLocaleDateString()}</b> · {m.weightKg} kg <Delta now={m.weightKg} prev={p?.weightKg} unit="kg" /> · {m.heightCm} cm · <b>{m.bodyFatPct != null ? m.bodyFatPct + '% grasa' : 'sin % grasa'}</b> <Delta now={m.bodyFatPct} prev={p?.bodyFatPct} unit="%" />
              <div className="muted">{[['Bícep', m.bicepsMm], ['Trícep', m.tricepsMm], ['Subescap.', m.subscapularMm], ['Suprail.', m.suprailiacMm], ['Cuello', m.neckCm], ['Cintura', m.waistCm], ['Cadera', m.hipCm], ['Pecho', m.chestCm], ['Brazo', m.armCm], ['Muslo', m.thighCm]].filter(([, v]) => v != null).map(([k, v]) => `${k} ${v}`).join(' · ')}</div>
            </div>
            <button aria-label="Editar medición" onClick={() => { setEditId(m.id); setF({ ...blank, ...Object.fromEntries(Object.entries(m).filter(([k]) => k in blank).map(([k, v]) => [k, v == null ? '' : k === 'date' ? String(v).slice(0, 10) : String(v)])) }); scrollTo(0, 0) }}>✎</button>
            <Btn className="danger" aria-label="Eliminar medición" onClick={async () => { if (confirm('¿Eliminar medición?') && await run(api.delMeasurement(m.id), 'Medición eliminada') !== undefined) load() }}>🗑</Btn>
          </div>
        ))}
      </section>
    </>
  )
}

declare global { interface Window { google?: any } }

function Login({ onLogin }: { onLogin: () => void }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID
    if (!clientId) { setErr('Falta VITE_GOOGLE_CLIENT_ID'); return }
    let tries = 0
    const t = setInterval(() => {
      if (!window.google?.accounts?.id) { if (++tries > 50) { clearInterval(t); setErr('No se pudo cargar Google') } return }
      clearInterval(t)
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async (r: { credential: string }) => {
          setBusy(true); setErr('')
          try { await api.loginGoogle(r.credential); onLogin() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
        },
      })
      window.google.accounts.id.renderButton(document.getElementById('gbtn'), { theme: 'outline', size: 'large', text: 'signin_with', locale: 'es' })
    }, 100)
    return () => clearInterval(t)
  }, [onLogin])
  return (
    <main style={{ textAlign: 'center', marginTop: '20vh' }}>
      <h1>🏋️ Mis rutinas</h1>
      <p className="muted">Inicia sesión para continuar</p>
      <div id="gbtn" style={{ display: 'flex', justifyContent: 'center', minHeight: 44 }} />
      {busy && <Spinner label="Iniciando sesión…" />}
      {err && <p className="error" role="alert">{err}</p>}
    </main>
  )
}

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed
      ? <main><p className="error" role="alert">Ocurrió un error inesperado.</p><button onClick={() => location.reload()}>Recargar</button></main>
      : this.props.children
  }
}

const TABS: ['routines' | 'calendar' | 'body', string, string][] = [['routines', '🏋️', 'Rutinas'], ['calendar', '📅', 'Calendario'], ['body', '📏', 'Cuerpo']]

type Theme = 'auto' | 'light' | 'dark'
const THEME_ICON: Record<Theme, string> = { auto: '🖥', light: '☀️', dark: '🌙' }
const THEME_NAME: Record<Theme, string> = { auto: 'automático', light: 'claro', dark: 'oscuro' }
/** Tema claro/oscuro/automático (sigue al sistema), recordado en el dispositivo. */
function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('gym_theme') as Theme) || 'auto')
  useEffect(() => {
    if (theme === 'auto') { document.documentElement.removeAttribute('data-theme'); localStorage.removeItem('gym_theme') }
    else { document.documentElement.dataset.theme = theme; localStorage.setItem('gym_theme', theme) }
  }, [theme])
  return [theme, () => setTheme((t) => (t === 'auto' ? 'light' : t === 'light' ? 'dark' : 'auto'))]
}

export default function App() {
  const [tab, setTab] = useState<'routines' | 'calendar' | 'body'>('routines')
  const [day, setDay] = useState(today())
  const [theme, cycleTheme] = useTheme()
  const [logged, setLogged] = useState(!!getToken())
  useEffect(() => {
    const f = () => { setLogged(false); notify('err', 'Tu sesión expiró, inicia sesión otra vez') }
    window.addEventListener('gym-logout', f)
    return () => window.removeEventListener('gym-logout', f)
  }, [])
  return (
    <ErrorBoundary>
      <Toaster />
      <SlowServerBanner />
      {!logged ? <Login onLogin={() => setLogged(true)} /> : (
        <>
          <header className="appbar">
            <h1>🏋️ Mis rutinas</h1>
            <div className="appbar-actions">
              <button aria-label={`Tema: ${THEME_NAME[theme]}. Cambiar`} title={`Tema: ${THEME_NAME[theme]}`} onClick={cycleTheme}>{THEME_ICON[theme]}</button>
              <button aria-label="Cerrar sesión" title="Cerrar sesión" onClick={() => { clearToken(); window.google?.accounts.id.disableAutoSelect(); setLogged(false) }}>⎋</button>
            </div>
          </header>
          <main>
            {tab === 'routines' ? <Routines day={day} setDay={setDay} /> : tab === 'calendar' ? <Calendar onPick={(d) => { setDay(d); setTab('routines') }} /> : <Body />}
          </main>
          <div className="tabbar" role="navigation" aria-label="Secciones">
            {TABS.map(([k, icon, name]) => (
              <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => { setTab(k); scrollTo({ top: 0 }) }}>
                <span className="ti" aria-hidden>{icon}</span><span>{name}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </ErrorBoundary>
  )
}
