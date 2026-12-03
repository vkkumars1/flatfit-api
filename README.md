# FlatFit API

Backend for the FlatFit roommate-matching web app. Runs on free tiers: Supabase (DB + storage) and Render (HTTP).

## Prereqs
- Node 20+
- A Supabase project with two buckets (`flatfit-public`, `flatfit-private`)

## Setup
```bash
npm install
cp .env.example .env    # then fill in Supabase values
npx prisma generate
npx prisma migrate deploy
npm run seed
npm run dev             # http://localhost:4000
```

## Scripts
- `npm run dev` - watch mode
- `npm run build` - compile TS
- `npm start` - run compiled
- `npm run typecheck` - tsc --noEmit
- `npm run lint` - eslint
- `npm run test` - vitest
- `npm run seed` - seed DB
- `npm run smoke` - black-box smoke test against `BASE_URL`

## Env variables
See `.env.example` for the full list. Required vs optional is documented there.

## Phone notifications
Set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (make them once with `npx web-push generate-vapid-keys`). Without them, notifications are simply off.

## Install app and notifications (how it works)

FlatFit is a **PWA (Progressive Web App)**: the same website can be installed on a phone like an app, and it can send notifications like Zomato or Swiggy. No Play Store or App Store needed.

### In one line (for interviews)

> "The site has a web manifest and a service worker, so phones can install it. For notifications I use the Web Push standard: the browser gives me a subscription, I save it in Postgres, and my Express server signs each notification with VAPID keys and sends it through the browser's own push service (Google for Chrome, Apple for Safari). The service worker shows it, even when the app is closed."

### The 4 pieces

| Piece | File | What it does |
|---|---|---|
| Manifest | `frontend/app/manifest.ts` | App name, logo, colours, opens full screen. This makes "Install" possible. |
| Service worker | `frontend/public/sw.js` | A small script the browser keeps running in the background. It receives a push and shows the notification, and opens the right page when tapped. |
| Prompts | `frontend/components/app-prompts.tsx` | The "Get the FlatFit app" banner and the "Don't miss a match 🔔" card. |
| Push service | `backend/src/services/push.ts` | Saves devices, sends likes, matches, messages and a daily nudge. |

### How "Install app" works

```mermaid
flowchart TD
  A[Someone opens the website] --> B{Which phone?}
  B -->|Android or Chrome| C[Browser fires 'beforeinstallprompt']
  C --> D[We show our banner with the logo]
  D -->|taps Install app| E[Browser's real install dialog]
  B -->|iPhone Safari| F[We show: tap Share, then Add to Home Screen]
  E --> G[FlatFit icon on the home screen, opens full screen]
  F --> G
  D -->|closes it| H[Hidden for 3 days]
```

### How a notification travels

```mermaid
sequenceDiagram
  participant P as Phone (FlatFit app)
  participant API as Express API
  participant DB as Postgres
  participant PS as Push service (Google / Apple)
  Note over P: 1. Turn on
  P->>P: Ask permission (Allow)
  P->>PS: Subscribe with our PUBLIC key
  PS-->>P: Subscription (a unique URL + keys)
  P->>API: POST /push/subscribe
  API->>DB: Save in PushSub table
  Note over API: 2. Something happens (like, match, message)
  API->>API: Sign with our PRIVATE key (VAPID) and encrypt
  API->>PS: Send to the saved URL
  PS->>P: Delivers, even if the app is closed
  P->>P: Service worker shows "It's a match with Priya! 🎉"
  P->>P: Tap opens /matches
```

### When notifications are sent

| Event | Example | Rule |
|---|---|---|
| Someone likes you | "Priya wants to be your flatmate 👀" | At most one per 10 minutes |
| A match | "It's a match with Priya! 🎉" | At most one per 10 minutes |
| A chat message | "Priya sent you a message 💬" | Only when the app is closed |
| Daily nudge | "Chai + swipes = perfect break ☕" | Once a day, 10 am to 9 pm India time |

### Safety and privacy

- Push needs a login: every `/push` route uses `requireAuth`.
- The private VAPID key lives only on the server (Render settings), never in the code.
- Logout unsubscribes the device, so the next person on that phone never sees the old account's notifications.
- When a phone turns notifications off, the push service answers `410 Gone` and we delete that device.
- Deleting the account deletes all its devices (database cascade).

### Likely interview questions

- **Why not a native app?** One codebase, no store approval, instant updates, free. A PWA covers install and notifications, which is what we needed.
- **What is VAPID?** A key pair that proves the notification really comes from our server. The browser gets the public key; only our server has the private key.
- **Why a service worker?** Notifications must show when the app is closed. Only a service worker runs in the background.
- **iPhone?** Works on iOS 16.4+, but only after the app is added to the Home Screen. That is an Apple rule.
- **How do you avoid spam?** Quiet periods, messages only when you're away, one nudge a day, and never at night.

Full project README: https://github.com/vkkumars1/flatfit

## Docs
- Swagger UI: http://localhost:4000/docs
- OpenAPI source: `docs/openapi.yaml`
- Postman: `postman/flatfit.postman_collection.json` (run with `npm run postman`)

## Connecting the frontend
Point the Next.js frontend at this API:
```
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_SOCKET_URL=http://localhost:4000
NEXT_PUBLIC_USE_MOCKS=false
```
