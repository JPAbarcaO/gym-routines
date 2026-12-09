// Lee una rutina manuscrita desde una foto usando Gemini (capa gratuita de Google AI Studio).
export interface ParsedExercise {
  name: string;
  category: "UPPER" | "CORE" | "LOWER" | "FULL_BODY";
  sets: number;
  reps: number;
  weightKg: number | null;
  metric: "WEIGHT" | "TIME";
  durationSec: number | null;
  notes: string | null;
}
export interface ParsedRoutine {
  routineName: string;
  exercises: ParsedExercise[];
}

const PROMPT = `Eres un lector de rutinas de gimnasio escritas a mano (en español). Lee la imagen y devuelve SOLO JSON con esta forma:
{"routineName": string, "exercises": [{"name": string, "category": "UPPER"|"CORE"|"LOWER"|"FULL_BODY", "sets": number, "reps": number, "weightKg": number|null, "metric": "WEIGHT"|"TIME", "durationSec": number|null, "notes": string|null}]}
Reglas: "3x12" = 3 series de 12 reps. category: UPPER=pecho/espalda/hombro/brazo, LOWER=piernas/glúteos, CORE=abdomen/lumbar, FULL_BODY=el resto. Si un ejercicio se mide por tiempo (planchas, cardio, "30s", "1 min", "20 min"), usa metric="TIME", durationSec=segundos por serie (1 min = 60), reps=1 y weightKg=null; si no, metric="WEIGHT" y durationSec=null. Si no hay dato, usa sets=3, reps=10, weightKg=null. No inventes ejercicios ilegibles.`;

export const configuredModels = () =>
  (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").split(",").map((m) => m.trim()).filter(Boolean);

export async function parseRoutineImage(buf: Buffer, mimeType: string): Promise<ParsedRoutine> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("Falta GEMINI_API_KEY en api/.env (gratis en https://aistudio.google.com/apikey)");
  const body = JSON.stringify({
    contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: mimeType, data: buf.toString("base64") } }] }],
    generationConfig: { response_mime_type: "application/json", temperature: 0 },
  });
  // Prueba cada modelo en orden. Por modelo: reintenta ante 503/429; si no sirve (404/503/429/5xx) pasa al siguiente.
  let res!: Response;
  let lastErr = "";
  for (const model of configuredModels()) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body,
      });
      if (res.ok || (res.status !== 503 && res.status !== 429)) break;
      console.warn(`Gemini ${model} ${res.status}, reintento ${attempt}/1…`);
      if (attempt < 2) await new Promise((r) => setTimeout(r, 3000));
    }
    if (res.ok) { console.log(`OCR con ${model}`); break; }
    lastErr = `Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`;
    console.warn(`OCR: ${model} falló (${res.status}), probando el siguiente…`);
    if (res.status === 400 || res.status === 401 || res.status === 403) break; // clave/petición mala: otro modelo no ayuda
  }
  if (!res.ok) throw new Error(lastErr);
  const data: any = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini no devolvió texto");
  return JSON.parse(text.replace(/^```json\s*|```$/g, "").trim());
}

// Consulta metadatos de un modelo (no consume cuota de generación).
export async function checkGeminiModel(model: string): Promise<{ ok: boolean; model: string; detail: string }> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { ok: false, model, detail: "falta GEMINI_API_KEY" };
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}`, {
      headers: { "x-goog-api-key": key },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const d: any = await res.json();
      return (d.supportedGenerationMethods ?? []).includes("generateContent")
        ? { ok: true, model, detail: "disponible para generateContent" }
        : { ok: false, model, detail: "existe pero no soporta generateContent" };
    }
    if (res.status === 404) return { ok: false, model, detail: "modelo NO disponible (404)" };
    if (res.status === 400 || res.status === 401 || res.status === 403) return { ok: false, model, detail: `clave rechazada (${res.status}): revisa GEMINI_API_KEY` };
    if (res.status === 429) return { ok: true, model, detail: "disponible (límite temporal de cuota, 429)" };
    return { ok: false, model, detail: `respuesta inesperada ${res.status}` };
  } catch {
    return { ok: false, model, detail: "no se pudo contactar a Google (red/tiempo agotado)" };
  }
}

// Modelos que la clave puede usar con imágenes (solo nombres), para elegir GEMINI_MODEL sin adivinar.
export async function listUsableModels(): Promise<string[]> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return [];
  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return [];
    const d: any = await res.json();
    return (d.models ?? [])
      .filter((m: any) => (m.supportedGenerationMethods ?? []).includes("generateContent") && /gemini/.test(m.name) && !/embedding|tts|image|live|audio|robotics|computer/.test(m.name))
      .map((m: any) => String(m.name).replace("models/", ""));
  } catch { return []; }
}
