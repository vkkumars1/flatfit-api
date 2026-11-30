# Deploying FlatFit (free)

## 1. Supabase
1. Sign up at https://supabase.com
2. Create a project. Pick the region closest to you.
3. Create two storage buckets:
   - `flatfit-public` (public)
   - `flatfit-private` (private, used for selfies)
4. Copy these values into the backend `.env`:
   - DATABASE_URL (the pooler URL, with `?pgbouncer=true` added at the end). The app sets its own pool size from `DB_POOL_SIZE` (default 5).
   - DIRECT_URL (used for migrations)
   - SUPABASE_URL
   - SUPABASE_SERVICE_ROLE_KEY

## 2. Run it locally
```
npm install
npx prisma generate
npx prisma migrate deploy   # or: npm run prisma:migrate for dev
npm run seed
npm run dev
```

## 3. Render (free web service)
1. Create a new Web Service that points at this repo.
2. Build command: `npm ci && npx prisma generate && npm run build`
3. Start command: `npx prisma migrate deploy && node dist/server.js`
4. Add every variable from `.env.example` in the Render dashboard.
5. Set `FRONTEND_ORIGIN` to your Vercel URL (for example `https://flatmate-five-zeta.vercel.app`).

## 4. Keep-alive
`.github/workflows/keepalive.yml` calls `/health` once a day so the free server stays awake. Add a repo secret named `BACKEND_URL`.

## 5. Backups
Once a week, run: `pg_dump "$DIRECT_URL" > backups/$(date +%F).sql`
