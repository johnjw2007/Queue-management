# Deployment Guide (Vercel Free + Render Free + Supabase + MongoDB Atlas)

## 1. Frontend (Vercel Hobby Free)
Set these public Environment Variables in Vercel (`queuesense-ai`):
- `VITE_SUPABASE_URL=https://lkotkpgwgzmodtikdhxd.supabase.co`
- `VITE_SUPABASE_ANON_KEY=sb_publishable_UJX2pQ_bXTgUjJUyTNcxeQ_D1PT0pn9`
- `VITE_API_BASE_URL=https://<your-render-service>.onrender.com`

Rules:
- Never add `SUPABASE_SERVICE_ROLE_KEY` or `MONGODB_URI` to Vercel frontend env vars.
- Never commit `.env` or `.env.local`.

## 2. Backend (Render Free Web Service via `render.yaml`)
Create a Web Service from branch `Pro-2` using `render.yaml` (`rootDir: backend`), and set the two secret env vars (`sync: false`) in the Render Dashboard:
- `SUPABASE_SERVICE_ROLE_KEY` (from Supabase Project Settings → API)
- `MONGODB_URI` (from MongoDB Atlas → Connect → Drivers for `queuesense_api` user)
- Update `ALLOWED_ORIGINS` if you add custom Vercel domains.
