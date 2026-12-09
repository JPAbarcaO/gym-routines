import type { NextFunction, Request, Response } from "express";
import { OAuth2Client } from "google-auth-library";
import jwt from "jsonwebtoken";

const client = new OAuth2Client();

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 16) throw new Error("Falta JWT_SECRET (mínimo 16 caracteres) en el entorno");
  return s;
}

export function authConfigured() {
  return !!process.env.GOOGLE_CLIENT_ID && (process.env.JWT_SECRET ?? "").length >= 16;
}

// Verifica el ID token de Google (firma, audiencia, expiración) y devuelve el perfil.
export async function verifyGoogle(idToken: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw new Error("Falta GOOGLE_CLIENT_ID");
  const ticket = await client.verifyIdToken({ idToken, audience: clientId });
  const p = ticket.getPayload();
  if (!p?.sub || !p.email || !p.email_verified) throw new Error("Cuenta de Google no verificada");
  const allowed = (process.env.ALLOWED_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (allowed.length && !allowed.includes(p.email.toLowerCase())) throw new Error("Este correo no está autorizado");
  return { googleId: p.sub, email: p.email, name: p.name ?? p.email };
}

export const signToken = (userId: number) => jwt.sign({ uid: userId }, secret(), { expiresIn: "30d" });

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const h = req.headers.authorization;
  try {
    if (!h?.startsWith("Bearer ")) throw new Error("no token");
    const payload = jwt.verify(h.slice(7), secret()) as { uid: number };
    res.locals.userId = payload.uid;
    next();
  } catch {
    res.status(401).json({ error: "No autenticado" });
  }
}
