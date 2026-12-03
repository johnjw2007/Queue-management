# QueueSense AI — Multi-Database Campus Queue Surveillance Platform

A full-stack, zero-investment-budget queue discipline and AI CCTV surveillance platform built for **Saveetha Engineering College** using:

- **Frontend**: React + Vite + Tailwind CSS + `face-api.js` (deployed on **Vercel Hobby Free**)
- **Backend API**: Node.js + Express + Zod + Helmet + Rate Limiting (deployed on **Render Free Tier** via [`render.yaml`](render.yaml))
- **Primary Database & Auth**: **Supabase Free Tier** (`queuesense-secure` PostgreSQL 17 + Supabase Auth JWT + strict Row-Level Security)
- **Secondary Document Store**: **MongoDB Atlas M0 Free Tier** (`queuesense_docs` for high-volume JSON telemetry, violation evidence, audit logs, and health snapshots with 30-day TTL bounds)
- **CI/CD**: GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml))

---

## Architecture & Data Routing

```
Vercel SPA (public anon key + API URL only)
  │  HTTPS + Bearer JWT (or scoped X-Display-Token for Monitor 2)
  ▼
Render Express Backend (server-side SERVICE_ROLE_KEY + MONGODB_URI)
  ├─ Structured / Relational / Auth ──► Supabase PostgreSQL (500 MB Free)
  ├─ Flexible JSON / Telemetry / Logs ─► MongoDB Atlas M0 (512 MB Free)
  └─ Cross-DB Metadata Index ──────────► public.storage_registry
```

> **Quota Rule**: Supabase (500 MB) and MongoDB Atlas M0 (512 MB) quotas are strictly independent and monitored separately via `GET /api/admin/db-health`.

---

## Security Highlights (Zero Weak Endpoints)
- **No plaintext passwords** in PostgreSQL or frontend state; all identities live in `auth.users` with bcrypt hashes.
- **Strict RLS** on all 15 `public` tables (`anon` has zero table access; students can read only their own rows; admins are verified via `private.is_admin()`).
- **Backend Enforcement**:
  - `POST /api/auth/login` uses exact-match lookup (wildcard characters rejected), Supabase Auth password verification, and rate limiting.
  - All `/api/admin/*` routes verify the caller's Supabase JWT and `public.profiles.role === 'admin'`.
  - `/display/cctv` supports revocable, SHA-256-hashed, camera-scoped `X-Display-Token` credentials (`/api/display/*`) that cannot access admin or student endpoints.
  - Mandatory password rotation enforced on first login when `must_change_password = true`.
  - Server-side violation cooldowns (`app_settings.violation_cooldown_sec`), atomic perk redemptions with rollback compensation, and idempotent monthly reward cycles.

---

## Local Setup

### 1. Supabase Schema (One-Shot Migration)
Apply [`supabase/migrations/001_queuesense_secure_full.sql`](supabase/migrations/001_queuesense_secure_full.sql) in the Supabase SQL Editor on any fresh free-tier project (creates all 15 RLS-locked tables, triggers, functions, 12 departments, 4 cameras, and 4 perks).

### 2. Backend (`backend/`)
```bash
cd backend
cp .env.example .env
# Fill in SUPABASE_SERVICE_ROLE_KEY, MONGODB_URI, SEED_ROOT_ADMIN_PASSWORD, SEED_STUDENT_DEFAULT_PASSWORD
npm install
npm run seed   # One-time Admin + Student Auth user creation
npm test       # Automated RBAC + Unified Router tests
npm start
```

### 3. Frontend (root)
```bash
cp .env.example .env.local
npm install
npm run lint
npm run build
npm run dev
```

See [`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) for Vercel + Render deployment instructions.
