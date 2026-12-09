import { useEffect, useState } from 'react'
import { api, clearToken, getToken, CATS, type Category, type Exercise, type Measurement, type Parsed, type Profile, type Routine } from './api'
import './index.css'

const num = (v: string) => (v === '' ? null : Number(v))

function CatSelect({ value, onChange }: { value: Category; onChange: (c: Category) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Category)}>
      {Object.entries(CATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  )
}

function ExerciseRow({ ex, reload }: { ex: Exercise; reload: () => void }) {
  const [edit, setEdit] = useState(false)
  const [f, setF] = useState(ex)
  if (!edit)
    return (
      <div className="ex">
        <div className="grow">
          <b>{ex.name}</b> <span className={'tag ' + ex.category}>{CATS[ex.category]}</span>
          <div className="muted">{ex.sets}×{ex.reps}{ex.weightKg != null && ` · ${ex.weightKg} kg`} · realizado {ex.timesDone} {ex.timesDone === 1 ? 'vez' : 'veces'}{ex.notes && ` · ${ex.notes}`}</div>
        </div>
        <button className="ok" onClick={async () => { await api.done(ex.id); reload() }}>✓ Hecho</button>
        <button onClick={() => setEdit(true)}>✎</button>
        <button className="danger" onClick={async () => { if (confirm('¿Eliminar ejercicio?')) { await api.delExercise(ex.id); reload() } }}>🗑</button>
      </div>
    )
  return (
    <div className="ex form">
      <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Nombre" />
      <CatSelect value={f.category} onChange={(category) => setF({ ...f, category })} />
      <input type="number" value={f.sets} onChange={(e) => setF({ ...f, sets: +e.target.value })} title="Series" />
      <input type="number" value={f.reps} onChange={(e) => setF({ ...f, reps: +e.target.value })} title="Reps" />
      <input type="number" value={f.weightKg ?? ''} onChange={(e) => setF({ ...f, weightKg: num(e.target.value) })} placeholder="kg" />
      <input value={f.notes ?? ''} onChange={(e) => setF({ ...f, notes: e.target.value || null })} placeholder="Notas" />
      <button className="ok" onClick={async () => { await api.editExercise(ex.id, { name: f.name, category: f.category, sets: f.sets, reps: f.reps, weightKg: f.weightKg, notes: f.notes, timesDone: f.timesDone }); setEdit(false); reload() }}>Guardar</button>
      <button onClick={() => setEdit(false)}>Cancelar</button>
    </div>
  )
}

function AddExercise({ routineId, reload }: { routineId: number; reload: () => void }) {
  const [f, setF] = useState({ name: '', category: 'FULL_BODY' as Category, sets: 3, reps: 10, weightKg: '' })
  return (
    <div className="ex form">
      <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Nuevo ejercicio" />
      <CatSelect value={f.category} onChange={(category) => setF({ ...f, category })} />
      <input type="number" value={f.sets} onChange={(e) => setF({ ...f, sets: +e.target.value })} title="Series" />
      <input type="number" value={f.reps} onChange={(e) => setF({ ...f, reps: +e.target.value })} title="Reps" />
      <input type="number" value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} placeholder="kg" />
      <button className="ok" disabled={!f.name.trim()} onClick={async () => { await api.addExercise(routineId, { ...f, weightKg: num(f.weightKg) }); setF({ ...f, name: '' }); reload() }}>+ Agregar</button>
    </div>
  )
}

function RoutineCard({ r, reload }: { r: Routine; reload: () => void }) {
  return (
    <section className="card">
      <header>
        <input className="title" defaultValue={r.name} onBlur={async (e) => { if (e.target.value !== r.name) { await api.editRoutine(r.id, { name: e.target.value }); reload() } }} />
        <CatSelect value={r.category} onChange={async (category) => { await api.editRoutine(r.id, { category }); reload() }} />
        <button className="danger" onClick={async () => { if (confirm('¿Eliminar rutina completa?')) { await api.delRoutine(r.id); reload() } }}>🗑</button>
      </header>
      {r.exercises.map((e) => <ExerciseRow key={e.id + '-' + e.timesDone} ex={e} reload={reload} />)}
      <AddExercise routineId={r.id} reload={reload} />
    </section>
  )
}

function PhotoImport({ reload }: { reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const upd = (i: number, patch: object) => setParsed((p) => p && { ...p, exercises: p.exercises.map((e, j) => (j === i ? { ...e, ...patch } : e)) })
  return (
    <section className="card">
      <header><b>📷 Importar rutina desde foto manuscrita</b></header>
      <input type="file" accept="image/*" capture="environment" disabled={busy} onChange={async (e) => {
        const file = e.target.files?.[0]; if (!file) return
        setBusy(true); setErr(''); setParsed(null)
        try { setParsed(await api.fromImage(file)) } catch (x) { setErr((x as Error).message) } finally { setBusy(false); e.target.value = '' }
      }} />
      {busy && <p className="muted">Leyendo imagen con IA…</p>}
      {err && <p className="error">{err}</p>}
      {parsed && (
        <>
          <p className="muted">Revisa y corrige antes de guardar:</p>
          <input className="title" value={parsed.routineName} onChange={(e) => setParsed({ ...parsed, routineName: e.target.value })} />
          {parsed.exercises.map((x, i) => (
            <div className="ex form" key={i}>
              <input value={x.name} onChange={(e) => upd(i, { name: e.target.value })} />
              <CatSelect value={x.category} onChange={(category) => upd(i, { category })} />
              <input type="number" value={x.sets} onChange={(e) => upd(i, { sets: +e.target.value })} />
              <input type="number" value={x.reps} onChange={(e) => upd(i, { reps: +e.target.value })} />
              <input type="number" value={x.weightKg ?? ''} onChange={(e) => upd(i, { weightKg: num(e.target.value) })} placeholder="kg" />
              <button className="danger" onClick={() => setParsed({ ...parsed, exercises: parsed.exercises.filter((_, j) => j !== i) })}>🗑</button>
            </div>
          ))}
          <button className="ok" onClick={async () => { await api.addRoutine({ name: parsed.routineName || 'Rutina', category: 'FULL_BODY', exercises: parsed.exercises }); setParsed(null); reload() }}>Guardar rutina</button>
        </>
      )}
    </section>
  )
}

function Routines() {
  const [rs, setRs] = useState<Routine[]>([])
  const [filter, setFilter] = useState<Category | 'ALL'>('ALL')
  const [name, setName] = useState('')
  const load = () => api.routines().then(setRs)
  useEffect(() => { load() }, [])
  const shown = rs.filter((r) => filter === 'ALL' || r.category === filter || r.exercises.some((e) => e.category === filter))
  return (
    <>
      <div className="chips">
        {(['ALL', ...Object.keys(CATS)] as const).map((c) => <button key={c} className={filter === c ? 'on' : ''} onClick={() => setFilter(c as Category | 'ALL')}>{c === 'ALL' ? 'Todas' : CATS[c as Category]}</button>)}
      </div>
      <PhotoImport reload={load} />
      <div className="ex form">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nueva rutina (ej. Día 1 pecho)" />
        <button className="ok" disabled={!name.trim()} onClick={async () => { await api.addRoutine({ name, category: filter === 'ALL' ? 'FULL_BODY' : filter }); setName(''); load() }}>+ Rutina</button>
      </div>
      {shown.map((r) => <RoutineCard key={r.id} r={r} reload={load} />)}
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
  const [list, setList] = useState<Measurement[]>([])
  const [profile, setProfile] = useState<Profile>()
  const blank = { date: new Date().toISOString().slice(0, 10), heightCm: '', weightKg: '', neckCm: '', waistCm: '', hipCm: '', chestCm: '', armCm: '', thighCm: '', bicepsMm: '', tricepsMm: '', subscapularMm: '', suprailiacMm: '' }
  const [f, setF] = useState<Record<string, string>>(blank)
  const [editId, setEditId] = useState<number>()
  const [err, setErr] = useState('')
  const load = () => api.measurements().then(setList)
  useEffect(() => { load(); api.profile().then(setProfile) }, [])
  const save = async () => {
    setErr('')
    try {
      const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, k === 'date' ? v : num(v)]))
      await api.saveMeasurement(body, editId); setF(blank); setEditId(undefined); load()
    } catch (x) { setErr((x as Error).message) }
  }
  const last = list[list.length - 1]
  return (
    <>
      <section className="card">
        <header><b>Perfil (para calcular % de grasa)</b></header>
        <div className="grid">
          <label>Sexo
            <select value={profile?.sex ?? 'MALE'} onChange={async (e) => setProfile(await api.setProfile({ sex: e.target.value as Profile['sex'] }))}>
              <option value="MALE">Hombre</option><option value="FEMALE">Mujer</option>
            </select>
          </label>
          <label>Fecha de nacimiento
            <input type="date" value={profile?.birthDate?.slice(0, 10) ?? ''} onChange={async (e) => setProfile(await api.setProfile({ birthDate: e.target.value || null }))} />
          </label>
        </div>
        <p className="muted">% grasa por los 4 pliegues (Durnin-Womersley) → necesita fecha de nacimiento. Si no hay pliegues, usa circunferencias (Navy US).</p>
        {profile && !profile.birthDate && <p className="error">Falta tu fecha de nacimiento: sin ella no se calcula con pliegues.</p>}
      </section>
      {last && (
        <div className="stats">
          <div><span>Peso</span><b>{last.weightKg} kg</b></div>
          <div><span>% grasa{last.bodyFatMethod && ` · ${METHOD[last.bodyFatMethod]}`}</span><b>{last.bodyFatPct ?? '—'}{last.bodyFatPct != null && '%'}</b></div>
          <div><span>Último</span><b>{new Date(last.date).toLocaleDateString()}</b></div>
        </div>
      )}
      <section className="card">
        <header><b>{editId ? 'Editar medición' : 'Nueva medición'}</b></header>
        <div className="grid">
          <label>Fecha<input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          {MAIN.map(([k, l]) => <label key={k}>{l}<input type="number" step="0.1" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
        </div>
        <details style={{ marginBottom: 8 }}>
          <summary className="muted">Circunferencias (opcional)</summary>
          <div className="grid" style={{ marginTop: 8 }}>
            {OPTIONAL.map(([k, l]) => <label key={k}>{l} (cm)<input type="number" step="0.1" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
          </div>
        </details>
        {err && <p className="error">{err}</p>}
        <button className="ok" onClick={save}>{editId ? 'Actualizar' : 'Guardar'}</button>
        {editId && <button onClick={() => { setEditId(undefined); setF(blank) }}>Cancelar</button>}
      </section>
      <section className="card">
        <header><b>Historial</b></header>
        {[...list].reverse().map((m) => (
          <div className="ex" key={m.id}>
            <div className="grow">
              <b>{new Date(m.date).toLocaleDateString()}</b> · {m.weightKg} kg · {m.heightCm} cm · <b>{m.bodyFatPct != null ? m.bodyFatPct + '% grasa' : 'sin % grasa'}</b>
              <div className="muted">{[['Bícep', m.bicepsMm], ['Trícep', m.tricepsMm], ['Subescap.', m.subscapularMm], ['Suprail.', m.suprailiacMm], ['Cuello', m.neckCm], ['Cintura', m.waistCm], ['Cadera', m.hipCm], ['Pecho', m.chestCm], ['Brazo', m.armCm], ['Muslo', m.thighCm]].filter(([, v]) => v != null).map(([k, v]) => `${k} ${v}`).join(' · ')}</div>
            </div>
            <button onClick={() => { setEditId(m.id); setF({ ...blank, ...Object.fromEntries(Object.entries(m).filter(([k]) => k in blank).map(([k, v]) => [k, v == null ? '' : k === 'date' ? String(v).slice(0, 10) : String(v)])) }); scrollTo(0, 0) }}>✎</button>
            <button className="danger" onClick={async () => { if (confirm('¿Eliminar medición?')) { await api.delMeasurement(m.id); load() } }}>🗑</button>
          </div>
        ))}
      </section>
    </>
  )
}

declare global { interface Window { google?: any } }

function Login({ onLogin }: { onLogin: () => void }) {
  const [err, setErr] = useState('')
  useEffect(() => {
    const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID
    if (!clientId) { setErr('Falta VITE_GOOGLE_CLIENT_ID'); return }
    let tries = 0
    const t = setInterval(() => {
      if (!window.google?.accounts?.id) { if (++tries > 50) { clearInterval(t); setErr('No se pudo cargar Google') } return }
      clearInterval(t)
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async (r: { credential: string }) => { try { await api.loginGoogle(r.credential); onLogin() } catch (e) { setErr((e as Error).message) } },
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
      {err && <p className="error">{err}</p>}
    </main>
  )
}

export default function App() {
  const [tab, setTab] = useState<'routines' | 'body'>('routines')
  const [logged, setLogged] = useState(!!getToken())
  useEffect(() => { const f = () => setLogged(false); window.addEventListener('gym-logout', f); return () => window.removeEventListener('gym-logout', f) }, [])
  if (!logged) return <Login onLogin={() => setLogged(true)} />
  return (
    <main>
      <h1>🏋️ Mis rutinas</h1>
      <nav>
        <button className={tab === 'routines' ? 'on' : ''} onClick={() => setTab('routines')}>Rutinas</button>
        <button className={tab === 'body' ? 'on' : ''} onClick={() => setTab('body')}>Cuerpo</button>
        <button style={{ marginLeft: 'auto' }} onClick={() => { clearToken(); window.google?.accounts.id.disableAutoSelect(); setLogged(false) }}>Salir</button>
      </nav>
      {tab === 'routines' ? <Routines /> : <Body />}
    </main>
  )
}
