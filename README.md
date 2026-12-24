# Northstar

A calm, mobile-first personal operating system: tasks, goals & projects,
habits, a calendar, and a journal with insights — in one understated,
editorial interface. Built as an installable Progressive Web App (iPhone
first, desktop compatible) with optional Supabase sync.

Six sections — Home, Tasks, Goals & Projects, Habits, Calendar, and
Journal & Insights — with bottom navigation on mobile, a sidebar on
desktop, light and dark themes, and a midnight navy / muted forest green /
sage / natural brown / neutral gray palette.

## Two modes, honestly

- **Local demo mode** (no setup): everything runs in the browser and data
  is kept in `localStorage`. It starts with clearly labeled demonstration
  data — a sample life you can poke at, edit, and clear from
  Settings → Demonstration data. Nothing leaves the device, and nothing
  syncs between devices.
- **Cloud mode** (Supabase configured + signed in): data lives in your own
  Supabase PostgreSQL database, protected by row-level security, and syncs
  across devices. On first sign-in the same labeled demonstration data is
  seeded into your account; clear it the same way when you're ready.

If Supabase is configured but nobody is signed in, Northstar shows an
email/password sign-in screen with a "Continue with local demo" path.
Settings → Account & storage always says which mode you're in.

## Architecture

```
React + TypeScript + Tailwind CSS (Vite)
  src/App.tsx        navigation, six views, forms, sign-in screen
  src/lib/api.ts     data layer: one getState read, small typed writes;
                     routes to Supabase or localStorage
  src/lib/supabase.ts  client built from VITE_SUPABASE_* env vars
  src/lib/demo.ts    the labeled demonstration data
  src/lib/types.ts   the shared entity model (UUID ids everywhere)
  src/theme.css      palette, typography, light/dark themes
vite-plugin-pwa      manifest + service worker (offline app shell)
supabase/schema.sql  tables, indexes, updated_at triggers, RLS policies
```

The data model is related entities, not siloed modules: categories
color-code everything; projects (and goals, via `kind`) gather milestones,
tasks, and events; habits keep one completion row per day; finished tasks
keep their completion timestamp. History is never overwritten, which is
what makes Insights honest.

Security: the Supabase **anon key is public by design** and safe in client
code *because* every table has row-level security policies restricting
rows to `auth.uid() = user_id`. Never put the `service_role` key in this
app or anywhere client-side.

## Run it locally

Requires Node 20+.

```bash
npm install
npm run dev        # http://localhost:5173 — local demo mode, no setup
```

Other scripts: `npm run build` (typecheck + production build),
`npm run preview` (serve the production build), `npm run typecheck`.

## Turn on Supabase (accounts + sync)

1. Create a free project at [supabase.com](https://supabase.com).
2. In the dashboard, open **SQL Editor → New query**, paste the whole of
   `supabase/schema.sql`, and run it. This creates the tables and the
   row-level security policies.
3. Open **Project Settings → API** and copy the **Project URL** and the
   **anon public** key.
4. Copy `.env.example` to `.env.local` and fill in:

   ```
   VITE_SUPABASE_URL=https://your-project-ref.supabase.co
   VITE_SUPABASE_ANON_KEY=your-anon-public-key
   ```

5. Restart `npm run dev`. You'll get the sign-in screen; create your
   account and you're in cloud mode.

Notes:

- By default Supabase requires email confirmation for new accounts
  (Authentication → Providers → Email). For a private single-user app you
  may prefer to turn confirmation off, and after creating your own
  account, disable new sign-ups entirely (Authentication → Settings) so
  nobody else can register.
- `.env.local` is git-ignored. Never commit real keys — even though the
  anon key is safe to ship, keeping it out of the repo is good hygiene.

## Deploy (free tier)

**Vercel:** import the repo (or run `vercel`), framework preset "Vite",
build command `npm run build`, output directory `dist`. Add
`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under
Settings → Environment Variables, then deploy.

**Netlify:** new site from the repo, build command `npm run build`,
publish directory `dist`, same two environment variables under
Site settings → Environment variables.

Either way you get a public HTTPS URL — required for PWA install and
service workers. After deploying, add your URL to Supabase under
Authentication → URL Configuration (Site URL) so auth emails link back
correctly.

## Install on iPhone

1. Open your deployed URL in **Safari** (PWA install on iOS goes through
   Safari, not Chrome).
2. Tap **Share → Add to Home Screen**.
3. Launch Northstar from the Home Screen icon — it runs full-screen, and
   the app shell works offline.

## Limitations (milestone one)

- **Push notifications are not implemented.** Reminders surface on Home
  and Calendar; they don't buzz your phone. Adding push would require:
  a Web Push subscription per device (supported for installed PWAs on
  iOS 16.4+), VAPID keys, storing subscriptions in Supabase, and a
  scheduler/sender (e.g. a Supabase Edge Function on a cron trigger)
  that sends notifications when reminders come due.
- **Offline:** the installed shell opens offline and local demo data
  works fully; cloud data needs a connection to load and save (no
  offline write queue yet).
- No recurring events, attachments, or journal search yet.
- Local demo data and cloud data are separate; signing in doesn't migrate
  local rows (the demo seed is the same either way, and it's meant to be
  cleared).

## Costs

- Supabase free tier: comfortably covers a single user (500 MB database,
  50k monthly active users — you are one person).
- Vercel/Netlify free tiers: comfortably cover this app.
- Optional custom domain: roughly $10–15/year. Nothing else is required,
  and there are no paid dependencies.
