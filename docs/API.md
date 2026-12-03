# FlatFit API

You can browse the live docs at `/docs` on the running server (Swagger UI). The full spec, in a format tools can read, is in `docs/openapi.yaml`.

## Base URL

- Local: `http://localhost:4000`
- Production: your Render URL (for example `https://flatfit-api.onrender.com`)

## Auth

Login uses an email and password. Here is the flow:

1. `POST /auth/email/signup { email, password, name? }` creates the account and returns `201 { user, isNewUser: true }` with **no tokens**: the person must sign in next. `POST /auth/email/signin { email, password }` (or `POST /auth/google`) returns `{ accessToken, refreshToken, user, isNewUser }` and sets an httpOnly refresh cookie on the `/auth` path. `isNewUser` is `true` only on the person's first ever sign in, so the app says "You're in" the first time and "Welcome back" after that.
2. Send `Authorization: Bearer <accessToken>` with every protected request. Every route that returns or changes data needs this. The only routes that work without it are sign up, sign in, refresh, logout, `/health` and the Razorpay webhook (which is checked by its signature instead).
3. The access token lasts 15 minutes. When it runs out, call `POST /auth/refresh` (it reads the cookie, or `{ refreshToken }` in the body) to get a new pair. Each refresh gives you a new refresh token. If an old refresh token is used again, the whole token family is revoked.
4. `POST /auth/logout` ends the session everywhere at once: it deletes the session's refresh tokens, makes its access tokens stop working immediately (even before they expire), disconnects its live sockets, and clears the cookie. It returns `204`.

## Error shape

```json
{ "error": { "code": "BAD_REQUEST", "message": "...", "details": { } } }
```

HTTP codes: `400 BAD_REQUEST`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `429 TOO_MANY`, `500 SERVER_ERROR`.

A `429` response always includes a `Retry-After` header, in seconds.

## Pagination

Every list endpoint returns `{ items, nextCursor }`. Treat `cursor` as an opaque string and pass it back as is. The default page size is `20` and the max is `50`.

## Endpoints at a glance

| Method | Path | Auth |
|---|---|---|
| GET | `/health` | public |
| POST | `/auth/email/signup` | public, creates the account only (no session) |
| POST | `/auth/email/signin` | public |
| POST | `/auth/google` | public (Google ID token checked against `GOOGLE_CLIENT_ID`) |
| POST | `/auth/refresh` | refresh token |
| POST | `/auth/logout` | refresh or access token |
| POST | `/auth/password/forgot` | public, always `204` (never says if the email exists) |
| POST | `/auth/password/reset` | one-time emailed token (dies when the password changes; logs out every device) |
| POST | `/auth/email/verify` | emailed token (tied to the address) |
| GET | `/me` | bearer (includes `emailVerified`) |
| POST | `/me/verify-email` | bearer, resends the confirm link |
| DELETE | `/me` | bearer, deletes the account and ends every session |
| GET | `/push/key` | bearer, the public key for phone notifications (null when off) |
| POST | `/push/subscribe` | bearer, saves this device for notifications |
| POST | `/push/unsubscribe` | bearer |
| PUT | `/me/profile` | bearer |
| PUT | `/me/lifestyle` | bearer |
| PUT | `/me/deal-breakers` | bearer |
| POST | `/me/photos/upload-url` | bearer |
| GET | `/discover?cursor=&city=&min=&max=` | bearer (cards carry `demo: true` for sample profiles) |
| POST | `/swipes` | bearer |
| GET | `/swipes/requests` | bearer |
| POST | `/swipes/respond` | bearer |
| GET | `/matches?cursor=` | bearer |
| GET | `/matches/:id/compatibility` | bearer |
| GET | `/matches/:id/messages?cursor=` | bearer |
| POST | `/matches/:id/messages` | bearer |
| GET | `/matches/:id/agreement` | bearer |
| POST | `/matches/:id/agreement` | bearer |
| PUT | `/agreements/:id/accept` | bearer |
| GET | `/listings?city=&min=&max=&verified=&cursor=` | bearer |
| GET | `/listings/:id` | bearer |
| POST | `/listings` | bearer |
| PUT | `/listings/:id` | owner |
| DELETE | `/listings/:id` | owner |
| POST | `/reports` | bearer |
| GET | `/blocks` | bearer |
| POST | `/blocks` | bearer |
| DELETE | `/blocks/:userId` | bearer |
| GET | `/payments/mode` | bearer |
| POST | `/payments/order` | bearer |
| POST | `/payments/webhook` | signature |
| POST | `/payments/mock-confirm` | bearer + DEMO_MODE |
| GET | `/admin/verifications?cursor=` | admin |
| PUT | `/admin/verifications/:id` | admin |

## Rate limits

- Sign up: 10 per 10 minutes for each IP.
- Sign in: 10 attempts per 10 minutes for each email from each IP.
- `messages`: 30 per minute for each user.
- Everything else: 100 per minute for each IP.

## Socket.io

Connect to the same origin as the API and pass the access token in the handshake:

```ts
io(SOCKET_URL, { auth: { token: accessToken } })
```

Rooms: after the handshake, each user joins the room `user:<id>` on their own.

- Client to server: `typing { matchId }`, `read { matchId }`.
- Server to client: `message`, `typing`, `read`, `match`.

Every event checks again that the user belongs to the match. Blocked users are filtered out.

## Listing shape (frontend contract)

```ts
{
  id, title, city, locality, rent, deposit,
  bills, description, photos:[{id,url}],
  amenities:string[], availableFrom, verified
}
```

The exact street address is never returned.
