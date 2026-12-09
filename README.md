# Gym Routines

Rutinas de gimnasio + medidas corporales / % grasa. API Express + Prisma + PostgreSQL, web Vite + React.

## Correr
```bash
source ~/.nvm/nvm.sh; nvm use --delete-prefix v26.13.1
npm install && npm run install:all
# Postgres: local (brew) -> createdb gym ; o docker compose up -d (puerto 5433, ajustar api/.env)
cp api/.env.example api/.env   # poner GEMINI_API_KEY (gratis: https://aistudio.google.com/apikey)
npm run db:push
npm run dev                    # web http://localhost:4200 (también por LAN), api :3000
```

## Notas
- OCR de manuscrito: Gemini (capa gratuita). La foto se interpreta, se muestra para corregir y recién ahí se guarda.
- % grasa: fórmula Navy US (talla + cuello + cintura; mujer + cadera). Cambia el sexo en la pestaña Cuerpo.
- Pendiente (al final): login con Google. El modelo `User` ya tiene `googleId`; hoy se usa un usuario único (`currentUser()` en `api/src/index.ts`).
