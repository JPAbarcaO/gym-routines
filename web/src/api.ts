export type Category = 'UPPER' | 'CORE' | 'LOWER' | 'FULL_BODY'
export const CATS: Record<Category, string> = { UPPER: 'Superior', CORE: 'Core', LOWER: 'Inferior', FULL_BODY: 'Full body' }

export interface Exercise { id: number; routineId: number; name: string; category: Category; sets: number; reps: number; weightKg: number | null; notes: string | null; timesDone: number }
export interface Routine { id: number; name: string; category: Category; exercises: Exercise[] }
export interface Measurement { id: number; date: string; heightCm: number; weightKg: number; neckCm: number | null; waistCm: number | null; hipCm: number | null; chestCm: number | null; armCm: number | null; thighCm: number | null; bicepsMm: number | null; tricepsMm: number | null; subscapularMm: number | null; suprailiacMm: number | null; bodyFatPct: number | null; bodyFatMethod: 'DURNIN' | 'NAVY' | null }
export interface Profile { name: string; sex: 'MALE' | 'FEMALE'; birthDate: string | null }
export interface Parsed { routineName: string; exercises: Omit<Exercise, 'id' | 'routineId' | 'timesDone'>[] }

const TOKEN_KEY = 'gym_token'
export const getToken = () => localStorage.getItem(TOKEN_KEY)
export const clearToken = () => localStorage.removeItem(TOKEN_KEY)

async function req<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken()
  const headers = { ...(init.headers as Record<string, string>), ...(token ? { Authorization: 'Bearer ' + token } : {}) }
  const r = await fetch((import.meta.env.VITE_API_URL ?? '') + '/api' + path, { ...init, headers })
  if (r.status === 401 && path !== '/auth/google') { clearToken(); window.dispatchEvent(new Event('gym-logout')) }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? r.statusText)
  return r.status === 204 ? (undefined as T) : r.json()
}
const json = (method: string, body?: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })

export const api = {
  loginGoogle: async (credential: string) => { const r = await req<{ token: string; user: { name: string; email: string } }>('/auth/google', json('POST', { credential })); localStorage.setItem(TOKEN_KEY, r.token); return r },
  profile: () => req<Profile>('/profile'),
  setProfile: (p: Partial<Profile>) => req<Profile>('/profile', json('PUT', p)),
  routines: () => req<Routine[]>('/routines'),
  addRoutine: (b: { name: string; category: Category; exercises?: unknown[] }) => req<Routine>('/routines', json('POST', b)),
  editRoutine: (id: number, b: Partial<Routine>) => req('/routines/' + id, json('PATCH', b)),
  delRoutine: (id: number) => req('/routines/' + id, { method: 'DELETE' }),
  addExercise: (rid: number, b: unknown) => req<Exercise>(`/routines/${rid}/exercises`, json('POST', b)),
  editExercise: (id: number, b: unknown) => req<Exercise>('/exercises/' + id, json('PATCH', b)),
  delExercise: (id: number) => req('/exercises/' + id, { method: 'DELETE' }),
  done: (id: number) => req<Exercise>(`/exercises/${id}/done`, json('POST')),
  fromImage: (file: File) => { const f = new FormData(); f.append('image', file); return req<Parsed>('/routines/from-image', { method: 'POST', body: f }) },
  measurements: () => req<Measurement[]>('/measurements'),
  saveMeasurement: (b: unknown, id?: number) => req<Measurement>(id ? '/measurements/' + id : '/measurements', json(id ? 'PUT' : 'POST', b)),
  delMeasurement: (id: number) => req('/measurements/' + id, { method: 'DELETE' }),
}
