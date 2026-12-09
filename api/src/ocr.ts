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
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: mimeType, data: buf.toString("base64") } }] }],
        generationConfig: { response_mime_type: "application/json", temperature: 0 },
      }),
    },
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data: any = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini no devolvió texto");
  return JSON.parse(text.replace(/^```json\s*|```$/g, "").trim());
}
