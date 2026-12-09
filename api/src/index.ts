import "dotenv/config";
import express from "express";
import cors from "cors";
import multer from "multer";
import { z } from "zod";
import { PrismaClient } from "@prisma/client";
import { ageAt, durninBodyFat, navyBodyFat } from "./bodyfat.js";
import { checkGeminiModel, configuredModels, listUsableModels, parseRoutineImage } from "./ocr.js";
import { authConfigured, requireAuth, signToken, verifyGoogle } from "./auth.js";

const prisma = new PrismaClient();
const app = express();
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(",") ?? true }));
app.get("/health", async (_req, res) => {
  try { await prisma.$queryRaw`SELECT 1`; res.json({ ok: true, db: "up" }); }
  catch { res.status(503).json({ ok: false, db: "down" }); }
});
app.use(express.json());
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const uid = (res: express.Response) => res.locals.userId as number;
const me = (res: express.Response) => prisma.user.findUniqueOrThrow({ where: { id: uid(res) } });
const ownRoutine = (id: number, res: express.Response) => prisma.routine.findFirstOrThrow({ where: { id, userId: uid(res) } });
const ownExercise = (id: number, res: express.Response) => prisma.exercise.findFirstOrThrow({ where: { id, routine: { userId: uid(res) } } });
const ownMeasurement = (id: number, res: express.Response) => prisma.bodyMeasurement.findFirstOrThrow({ where: { id, userId: uid(res) } });

const dayStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const toDay = (d?: string) => new Date((d ?? new Date().toISOString().slice(0, 10)) + "T00:00:00.000Z");

// ---------- Login con Google ----------
app.post("/api/auth/google", async (req, res) => {
  if (!authConfigured()) return res.status(500).json({ error: "Login no configurado: falta GOOGLE_CLIENT_ID o JWT_SECRET (mínimo 16 caracteres) en el servidor" });
  const { credential } = z.object({ credential: z.string().min(10) }).parse(req.body);
  let g;
  try { g = await verifyGoogle(credential); } catch (e: any) { return res.status(401).json({ error: e.message ?? "Token inválido" }); }
  console.log("Login Google OK, creando/buscando usuario…");
  const user = await prisma.user.upsert({
    where: { googleId: g.googleId },
    update: { email: g.email },
    create: { googleId: g.googleId, email: g.email, name: g.name },
  });
  res.json({ token: signToken(user.id), user: { name: user.name, email: user.email } });
});

app.use("/api", requireAuth); // todo lo que sigue exige sesión

const Cat = z.enum(["UPPER", "CORE", "LOWER", "FULL_BODY"]); // categoría de un ejercicio
const DayCat = z.enum(["UPPER", "LOWER", "FULL_BODY"]); // tipo de día de una rutina (el core va dentro de cualquiera)
const ExerciseBase = z.object({
  name: z.string().min(1),
  category: Cat.default("FULL_BODY"),
  sets: z.coerce.number().int().min(1).default(3),
  reps: z.coerce.number().int().min(1).default(10),
  weightKg: z.coerce.number().min(0).max(1000).nullable().optional(),
  metric: z.enum(["WEIGHT", "TIME"]).default("WEIGHT"),
  durationSec: z.coerce.number().int().min(1).max(86400).nullable().optional(),
  notes: z.string().nullable().optional(),
});
// Un ejercicio por tiempo necesita su duración por serie (vale al crear sola o dentro de una rutina).
const ExerciseIn = ExerciseBase.refine((e) => e.metric !== "TIME" || !!e.durationSec, { message: "Falta la duración", path: ["durationSec"] });

// ---------- Perfil ----------
app.get("/api/profile", async (_req, res) => res.json(await me(res)));
app.put("/api/profile", async (req, res) => {
  const body = z.object({ name: z.string().optional(), sex: z.enum(["MALE", "FEMALE"]).optional(), birthDate: z.coerce.date().nullable().optional() }).parse(req.body);
  res.json(await prisma.user.update({ where: { id: uid(res) }, data: body }));
});

// ---------- Plan del día (qué rutina se entrena cada fecha) ----------
app.get("/api/day-plan", async (req, res) => {
  const { day } = z.object({ day: dayStr }).parse(req.query);
  const plan = await prisma.dayPlan.findUnique({ where: { userId_day: { userId: uid(res), day: toDay(day) } } });
  res.json({ day, category: plan?.category ?? null });
});
// ---------- Calendario mensual: tipo de día y % de avance por fecha ----------
app.get("/api/calendar", async (req, res) => {
  const { month } = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).parse(req.query);
  const [y, m] = month.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1)), to = new Date(Date.UTC(y, m, 1));
  const [plans, logs, routines] = await Promise.all([
    prisma.dayPlan.findMany({ where: { userId: uid(res), day: { gte: from, lt: to } } }),
    prisma.exerciseLog.findMany({ where: { day: { gte: from, lt: to }, exercise: { routine: { userId: uid(res) } } }, include: { exercise: { include: { routine: true } } } }),
    prisma.routine.findMany({ where: { userId: uid(res) }, include: { exercises: true } }),
  ]);
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const days = new Map<string, { category: string | null; done: number; target: number }>();
  const get = (d: string) => days.get(d) ?? days.set(d, { category: null, done: 0, target: 0 }).get(d)!;
  for (const p of plans) get(key(p.day)).category = p.category;
  const logOf = new Map(logs.map((l) => [key(l.day) + ":" + l.exerciseId, l]));
  for (const [d, info] of [...days]) {
    if (!info.category) continue;
    for (const r of routines.filter((r) => r.category === info.category))
      for (const e of r.exercises) {
        const l = logOf.get(d + ":" + e.id);
        if (l?.skipped) continue;
        const target = l?.sets ?? e.sets;
        info.target += target; info.done += Math.min(l?.setsDone ?? 0, target);
      }
  }
  // Días con series registradas pero sin plan: se cuentan solo por lo registrado.
  for (const l of logs) {
    const d = key(l.day), info = get(d);
    if (info.category || l.skipped) continue;
    info.target += l.sets; info.done += Math.min(l.setsDone, l.sets);
  }
  res.json([...days].map(([day, v]) => ({ day, category: v.category, setsDone: v.done, setsTarget: v.target })).sort((a, b) => a.day.localeCompare(b.day)));
});
app.put("/api/day-plan", async (req, res) => {
  const b = z.object({ day: dayStr, category: DayCat.nullable() }).parse(req.body);
  const where = { userId_day: { userId: uid(res), day: toDay(b.day) } };
  if (b.category === null) await prisma.dayPlan.deleteMany({ where: { userId: uid(res), day: toDay(b.day) } });
  else await prisma.dayPlan.upsert({ where, update: { category: b.category }, create: { userId: uid(res), day: toDay(b.day), category: b.category } });
  res.json({ day: b.day, category: b.category });
});

// ---------- Rutinas ----------

app.get("/api/routines", async (req, res) => {
  const { day } = z.object({ day: dayStr.optional() }).parse(req.query);
  const d = day ?? new Date().toISOString().slice(0, 10);
  const rs = await prisma.routine.findMany({
    where: { userId: uid(res) },
    include: { exercises: { orderBy: { id: "asc" } } },
    orderBy: { id: "asc" },
  });
  const logs = await prisma.exerciseLog.findMany({
    where: { day: toDay(d), exercise: { routine: { userId: uid(res) } } },
  });
  const byEx = new Map(logs.map((l) => [l.exerciseId, l]));
  // Último peso usado antes de ese día, para precargarlo.
  const prev = await prisma.exerciseLog.findMany({
    where: { day: { lt: toDay(d) }, weightKg: { not: null }, exercise: { routine: { userId: uid(res) } } },
    orderBy: { day: "desc" },
    distinct: ["exerciseId"],
    select: { exerciseId: true, weightKg: true },
  });
  const prevW = new Map(prev.map((l) => [l.exerciseId, l.weightKg]));
  const prevD = new Map((await prisma.exerciseLog.findMany({
    where: { day: { lt: toDay(d) }, durationSec: { not: null }, exercise: { routine: { userId: uid(res) } } },
    orderBy: { day: "desc" },
    distinct: ["exerciseId"],
    select: { exerciseId: true, durationSec: true },
  })).map((l) => [l.exerciseId, l.durationSec]));
  res.json(rs.map((r) => ({
    ...r,
    exercises: r.exercises.map((e) => ({
      ...e,
      progress: {
        day: d,
        setsDone: byEx.get(e.id)?.setsDone ?? 0,
        setsTarget: byEx.get(e.id)?.sets ?? e.sets,
        skipped: byEx.get(e.id)?.skipped ?? false,
        weightKg: byEx.has(e.id) ? byEx.get(e.id)!.weightKg : (prevW.get(e.id) ?? e.weightKg),
        durationSec: byEx.has(e.id) ? byEx.get(e.id)!.durationSec : (prevD.get(e.id) ?? e.durationSec),
      },
    })),
  })));
});
app.post("/api/routines", async (req, res) => {
  const u = { id: uid(res) };
  const body = z.object({ name: z.string().min(1), category: DayCat.default("FULL_BODY"), exercises: z.array(ExerciseIn).default([]) }).parse(req.body);
  res.json(await prisma.routine.create({
    data: { userId: u.id, name: body.name, category: body.category, exercises: { create: body.exercises } },
    include: { exercises: true },
  }));
});
app.patch("/api/routines/:id", async (req, res) => {
  await ownRoutine(+req.params.id, res);
  const body = z.object({ name: z.string().min(1).optional(), category: DayCat.optional() }).parse(req.body);
  res.json(await prisma.routine.update({ where: { id: +req.params.id }, data: body }));
});
app.delete("/api/routines/:id", async (req, res) => {
  await ownRoutine(+req.params.id, res);
  await prisma.routine.delete({ where: { id: +req.params.id } });
  res.status(204).end();
});

// ---------- Ejercicios ----------
app.post("/api/routines/:id/exercises", async (req, res) => {
  await ownRoutine(+req.params.id, res);
  const body = ExerciseIn.parse(req.body);
  res.json(await prisma.exercise.create({ data: { ...body, routineId: +req.params.id } }));
});
app.patch("/api/exercises/:id", async (req, res) => {
  await ownExercise(+req.params.id, res);
  const body = ExerciseBase.partial().parse(req.body);
  const cur = await ownExercise(+req.params.id, res);
  if ((body.metric ?? cur.metric) === "TIME" && !(body.durationSec !== undefined ? body.durationSec : cur.durationSec)) throw new z.ZodError([]);
  res.json(await prisma.exercise.update({ where: { id: +req.params.id }, data: body }));
});
app.delete("/api/exercises/:id", async (req, res) => {
  await ownExercise(+req.params.id, res);
  await prisma.exercise.delete({ where: { id: +req.params.id } });
  res.status(204).end();
});
// Avance de un ejercicio en un día: series hechas (checkboxes) y series objetivo (botón +).
// "Veces realizadas" = cantidad de días en que se completaron todas las series.
app.put("/api/exercises/:id/progress", async (req, res) => {
  const id = +req.params.id;
  const ex = await ownExercise(id, res);
  const b = z.object({
    day: dayStr,
    setsDone: z.coerce.number().int().min(0).max(50).optional(),
    setsTarget: z.coerce.number().int().min(1).max(50).optional(),
    weightKg: z.coerce.number().min(0).max(1000).nullable().optional(),
    durationSec: z.coerce.number().int().min(1).max(86400).nullable().optional(),
  }).parse(req.body);
  const day = toDay(b.day);
  const cur = await prisma.exerciseLog.findUnique({ where: { exerciseId_day: { exerciseId: id, day } } });
  const target = b.setsTarget ?? cur?.sets ?? ex.sets;
  const done = Math.min(b.setsDone ?? cur?.setsDone ?? 0, target);
  const prevLog = cur ? null : await prisma.exerciseLog.findFirst({ where: { exerciseId: id, day: { lt: day }, weightKg: { not: null } }, orderBy: { day: "desc" } });
  const weight = b.weightKg !== undefined ? b.weightKg : cur ? cur.weightKg : (prevLog?.weightKg ?? ex.weightKg);
  const prevDur = cur ? null : await prisma.exerciseLog.findFirst({ where: { exerciseId: id, day: { lt: day }, durationSec: { not: null } }, orderBy: { day: "desc" } });
  const duration = b.durationSec !== undefined ? b.durationSec : cur ? cur.durationSec : (prevDur?.durationSec ?? ex.durationSec);
  await prisma.exerciseLog.upsert({
    where: { exerciseId_day: { exerciseId: id, day } },
    update: { sets: target, setsDone: done, ...(b.weightKg !== undefined && { weightKg: b.weightKg }), ...(b.durationSec !== undefined && { durationSec: b.durationSec }) },
    create: { exerciseId: id, day, sets: target, setsDone: done, reps: ex.reps, weightKg: weight, durationSec: duration },
  });
  const [{ count }] = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*)::bigint AS count FROM "ExerciseLog" WHERE "exerciseId" = ${id} AND NOT "skipped" AND "setsDone" > 0 AND "setsDone" >= "sets"`;
  const updated = await prisma.exercise.update({ where: { id }, data: { timesDone: Number(count) } });
  res.json({ ...updated, progress: { day: b.day, setsDone: done, setsTarget: target, weightKg: weight, durationSec: duration, skipped: cur?.skipped ?? false } });
});
// Acciones en lote sobre varios ejercicios (todos deben ser del usuario).
const Ids = z.array(z.coerce.number().int()).min(1).max(200);
const ownedExercises = async (ids: number[], res: express.Response) => {
  const owned = await prisma.exercise.findMany({ where: { id: { in: ids }, routine: { userId: uid(res) } } });
  if (owned.length !== new Set(ids).size) throw Object.assign(new Error("not found"), { code: "P2025" });
  return owned;
};
// Quitar (o restaurar) ejercicios de un día concreto, sin borrarlos de la rutina.
app.post("/api/exercises/bulk/skip", async (req, res) => {
  const b = z.object({ day: dayStr, ids: Ids, skipped: z.boolean() }).parse(req.body);
  const owned = await ownedExercises(b.ids, res);
  const day = toDay(b.day);
  await prisma.$transaction(owned.map((ex) => prisma.exerciseLog.upsert({
    where: { exerciseId_day: { exerciseId: ex.id, day } },
    update: { skipped: b.skipped },
    create: { exerciseId: ex.id, day, sets: ex.sets, setsDone: 0, reps: ex.reps, weightKg: ex.weightKg, durationSec: ex.durationSec, skipped: b.skipped },
  })));
  const ids = owned.map((e) => e.id);
  await prisma.$executeRaw`UPDATE "Exercise" e SET "timesDone" = (SELECT COUNT(*) FROM "ExerciseLog" l WHERE l."exerciseId" = e.id AND NOT l."skipped" AND l."setsDone" > 0 AND l."setsDone" >= l."sets") WHERE e.id = ANY(${ids}::int[])`;
  res.json({ ok: true, count: ids.length });
});
// Eliminar definitivamente varios ejercicios.
app.post("/api/exercises/bulk/delete", async (req, res) => {
  const b = z.object({ ids: Ids }).parse(req.body);
  const owned = await ownedExercises(b.ids, res);
  await prisma.exercise.deleteMany({ where: { id: { in: owned.map((e) => e.id) } } });
  res.json({ ok: true, count: owned.length });
});

app.get("/api/exercises/:id/logs", async (req, res) => {
  await ownExercise(+req.params.id, res);
  res.json(await prisma.exerciseLog.findMany({ where: { exerciseId: +req.params.id }, orderBy: { day: "desc" }, take: 60 }));
});

// ---------- OCR: foto manuscrita -> rutina (vista previa; el front confirma y guarda con POST /api/routines) ----------
app.post("/api/routines/from-image", upload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Falta el archivo 'image'" });
  try {
    res.json(await parseRoutineImage(req.file.buffer, req.file.mimetype));
  } catch (e: any) {
    console.error("OCR:", e?.message);
    const m = String(e?.message ?? "");
    const msg = /Falta GEMINI_API_KEY/.test(m) ? "Falta GEMINI_API_KEY en el servidor"
      : /Gemini 404/.test(m) ? "El modelo de Gemini configurado ya no está disponible (cambia GEMINI_MODEL)"
      : /Gemini 503/.test(m) ? "Gemini está con alta demanda ahora mismo, intenta de nuevo en un minuto"
      : /Gemini 429/.test(m) ? "Límite gratuito de Gemini alcanzado, intenta más tarde"
      : /Gemini 40[13]/.test(m) ? "La clave de Gemini no es válida"
      : "No se pudo leer la imagen";
    res.status(502).json({ error: msg });
  }
});

// ---------- Medidas corporales ----------
const MeasIn = z.object({
  date: z.coerce.date().optional(),
  heightCm: z.coerce.number().positive(),
  weightKg: z.coerce.number().positive(),
  neckCm: z.coerce.number().positive().nullable().optional(),
  waistCm: z.coerce.number().positive().nullable().optional(),
  hipCm: z.coerce.number().positive().nullable().optional(),
  chestCm: z.coerce.number().positive().nullable().optional(),
  armCm: z.coerce.number().positive().nullable().optional(),
  thighCm: z.coerce.number().positive().nullable().optional(),
  bicepsMm: z.coerce.number().positive().nullable().optional(),
  tricepsMm: z.coerce.number().positive().nullable().optional(),
  subscapularMm: z.coerce.number().positive().nullable().optional(),
  suprailiacMm: z.coerce.number().positive().nullable().optional(),
});
// Prioridad: pliegues (Durnin-Womersley, requiere fecha de nacimiento) y si no, circunferencias (Navy).
function calcBodyFat(u: { sex: "MALE" | "FEMALE"; birthDate: Date | null }, b: z.infer<typeof MeasIn>) {
  if (u.birthDate) {
    const v = durninBodyFat(u.sex, ageAt(u.birthDate, b.date ?? new Date()), b.bicepsMm, b.tricepsMm, b.subscapularMm, b.suprailiacMm);
    if (v != null) return { bodyFatPct: v, bodyFatMethod: "DURNIN" };
  }
  const n = navyBodyFat(u.sex, b.heightCm, b.neckCm, b.waistCm, b.hipCm);
  return { bodyFatPct: n, bodyFatMethod: n != null ? "NAVY" : null };
}
app.get("/api/measurements", async (_req, res) => {
  const u = { id: uid(res) };
  res.json(await prisma.bodyMeasurement.findMany({ where: { userId: u.id }, orderBy: { date: "asc" } }));
});
app.post("/api/measurements", async (req, res) => {
  const u = await me(res);
  const b = MeasIn.parse(req.body);
  res.json(await prisma.bodyMeasurement.create({ data: { ...b, userId: u.id, ...calcBodyFat(u, b) } }));
});
app.put("/api/measurements/:id", async (req, res) => {
  const u = await me(res);
  await ownMeasurement(+req.params.id, res);
  const b = MeasIn.parse(req.body);
  res.json(await prisma.bodyMeasurement.update({ where: { id: +req.params.id }, data: { ...b, ...calcBodyFat(u, b) } }));
});
app.delete("/api/measurements/:id", async (req, res) => {
  await ownMeasurement(+req.params.id, res);
  await prisma.bodyMeasurement.delete({ where: { id: +req.params.id } });
  res.status(204).end();
});

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  if (err instanceof z.ZodError) return res.status(400).json({ error: "Datos inválidos" });
  if (err?.code === "P2025") return res.status(404).json({ error: "No encontrado" });
  res.status(500).json({ error: `Error interno (${err?.name ?? "Error"}${err?.code ? " " + err.code : ""})` });
});

const port = Number(process.env.PORT ?? 3000);

// Nunca imprime usuario/clave: solo host y nombre de la BD.
function dbTarget() {
  try {
    const u = new URL(process.env.DATABASE_URL ?? "");
    return `${u.hostname}:${u.port || 5432}${u.pathname}`;
  } catch {
    return "DATABASE_URL inválida o no definida";
  }
}

async function checkDb() {
  const t0 = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    console.log(`\x1b[32m✔ Base de datos conectada\x1b[0m  ${dbTarget()}  (${Date.now() - t0} ms)`);
  } catch (e: any) {
    const code = e?.code ? ` [${e.code}]` : "";
    console.error(`\x1b[31m✘ Sin conexión a la base de datos\x1b[0m${code}  ${dbTarget()}`);
    const m = String(e?.message ?? "");
    const why = /password authentication failed|Authentication failed/i.test(m) ? "Usuario o clave incorrectos (revisa la clave en DATABASE_URL; sin corchetes [])"
      : /Tenant or user not found/i.test(m) ? "Usuario/proyecto incorrecto: debe ser postgres.<project-ref> en el pooler"
      : /Can't reach|ECONNREFUSED|ENOTFOUND|timed out/i.test(m) ? "No se pudo conectar: revisa usuario/clave, host, puerto y que el proyecto no esté pausado"
      : /prepared statement|pgbouncer/i.test(m) ? "Falta ?pgbouncer=true al final de DATABASE_URL (puerto 6543)"
      : /invalid|scheme|parse/i.test(m) ? "DATABASE_URL mal formada (¿caracteres especiales en la clave sin codificar?)"
      : "Causa no identificada";
    console.error(`  Causa probable: ${why}`);
  }
  console.log(authConfigured() ? "\x1b[32m✔ Login Google configurado\x1b[0m" : "\x1b[31m✘ Login Google NO configurado: falta GOOGLE_CLIENT_ID o JWT_SECRET (mín. 16 caracteres)\x1b[0m");
  for (const [i, model] of configuredModels().entries()) {
    const g = await checkGeminiModel(model);
    const tag = i === 0 ? "principal" : `respaldo ${i}`;
    console.log(`\x1b[${g.ok ? 32 : 31}m${g.ok ? "✔" : "✘"} IA fotos (${tag}): ${g.model} — ${g.detail}\x1b[0m`);
  }
  const usable = await listUsableModels();
  if (usable.length) console.log(`\x1b[36mℹ Modelos Gemini disponibles con tu clave: ${usable.join(", ")}\x1b[0m`);
}

app.listen(port, "0.0.0.0", () => {
  console.log(`\x1b[36m▶ API escuchando en el puerto ${port}\x1b[0m`);
  void checkDb();
});
