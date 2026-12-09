// Lee una rutina manuscrita desde una foto usando Gemini (capa gratuita de Google AI Studio).
export interface ParsedExercise {
  name: string;
  category: "UPPER" | "CORE" | "LOWER" | "FULL_BODY";
  sets: number;
  reps: number;
  weightKg: number | null;
  notes: string | null;
}
export interface ParsedRoutine {
  routineName: string;
  exercises: ParsedExercise[];
}

const PROMPT = `Eres un lector de rutinas de gimnasio escritas a mano (en español). Lee la imagen y devuelve SOLO JSON con esta forma:
{"routineName": string, "exercises": [{"name": string, "category": "UPPER"|"CORE"|"LOWER"|"FULL_BODY", "sets": number, "reps": number, "weightKg": number|null, "notes": string|null}]}
Reglas: "3x12" = 3 series de 12 reps. category: UPPER=pecho/espalda/hombro/brazo, LOWER=piernas/glúteos, CORE=abdomen/lumbar, FULL_BODY=el resto. Si no hay dato, usa sets=3, reps=10, weightKg=null. No inventes ejercicios ilegibles.`;

export async function parseRoutineImage(buf: Buffer, mimeType: string): Promise<ParsedRoutine> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("Falta GEMINI_API_KEY en api/.env (gratis en https://aistudio.google.com/apikey)");
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const body = JSON.stringify({
    contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: mimeType, data: buf.toString("base64") } }] }],
    generationConfig: { response_mime_type: "application/json", temperature: 0 },
  });
  // Reintenta ante alta demanda (503) o límite momentáneo (429): 3 intentos con espera creciente.
  let res!: Response;
  for (let attempt = 1; attempt <= 3; attempt++) {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body,
    });
    if (res.ok || (res.status !== 503 && res.status !== 429)) break;
    if (attempt < 3) {
      console.warn(`Gemini ${res.status}, reintento ${attempt}/2…`);
      await new Promise((r) => setTimeout(r, attempt * 3000));
    }
  }
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data: any = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini no devolvió texto");
  return JSON.parse(text.replace(/^```json\s*|```$/g, "").trim());
}

// Consulta metadatos del modelo (no consume cuota de generación) para saber si está disponible.
export async function checkGeminiModel(): Promise<{ ok: boolean; model: string; detail: string }> {
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { ok: false, model, detail: "falta GEMINI_API_KEY" };
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}`, {
      headers: { "x-goog-api-key": key },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const d: any = await res.json();
      const methods: string[] = d.supportedGenerationMethods ?? [];
      return methods.includes("generateContent")
        ? { ok: true, model, detail: "disponible para generateContent" }
        : { ok: false, model, detail: "existe pero no soporta generateContent" };
    }
    if (res.status === 404) return { ok: false, model, detail: "modelo NO disponible (404): cambia GEMINI_MODEL" };
    if (res.status === 400 || res.status === 401 || res.status === 403) return { ok: false, model, detail: `clave rechazada (${res.status}): revisa GEMINI_API_KEY` };
    if (res.status === 429) return { ok: true, model, detail: "disponible (límite temporal de cuota, 429)" };
    return { ok: false, model, detail: `respuesta inesperada ${res.status}` };
  } catch {
    return { ok: false, model, detail: "no se pudo contactar a Google (red/tiempo agotado)" };
  }
}
