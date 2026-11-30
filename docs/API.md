# FlatFit API

You can browse the live docs at `/docs` on the running server (Swagger UI). The full spec, in a format tools can read, is in `docs/openapi.yaml`.

## Base URL

- Local: `http://localhost:4000`
- Production: your Render URL (for example `https://flatfit-api.onrender.com`)

## Auth

Login uses a one-time code (OTP) sent to the phone. Here is the flow:

1. `POST /auth/send-otp { phone }` returns `{ ok, resendInSeconds }`. When `DEMO_MODE=true` and `phone === DEMO_PHONE`, the code is always `DEMO_OTP` (default `123456`).
2. `POST /auth/verify-otp { phone, otp }` returns `{ accessToken, user, isNewUser }`. It also sets an httpOnly refresh cookie on the `/auth` path.
3. Send `Authorization: Bearer <accessToken>` with every protected request.
4. The access token lasts 15 minutes. When it runs out, call `POST /auth/refresh` (it reads the cookie) to get `{ accessToken, user }`. Each refresh gives you a new refresh token. If an old refresh token is used again, the whole token family is revoked.
5. `POST /auth/logout` clears the cookie and revokes the token family. It returns `204`.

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
| POST | `/auth/send-otp` | public |
| POST | `/auth/verify-otp` | public |
| POST | `/auth/refresh` | cookie |
| POST | `/auth/logout` | bearer |
| GET | `/me` | bearer |
| PUT | `/me/profile` | bearer |
| PUT | `/me/lifestyle` | bearer |
| PUT | `/me/deal-breakers` | bearer |
| POST | `/me/photos/upload-url` | bearer |
| GET | `/discover?cursor=&city=&min=&max=` | bearer |
| POST | `/swipes` | bearer |
| GET | `/matches?cursor=` | bearer |
| GET | `/matches/:id/compatibility` | bearer |
| GET | `/matches/:id/messages?cursor=` | bearer |
| POST | `/matches/:id/messages` | bearer |
| GET | `/matches/:id/agreement` | bearer |
| POST | `/matches/:id/agreement` | bearer |
| PUT | `/agreements/:id/accept` | bearer |
| GET | `/listings?city=&min=&max=&verified=&cursor=` | public |
| GET | `/listings/:id` | public |
| POST | `/listings` | bearer |
| PUT | `/listings/:id` | owner |
| DELETE | `/listings/:id` | owner |
| POST | `/reports` | bearer |
| GET | `/blocks` | bearer |
| POST | `/blocks` | bearer |
| DELETE | `/blocks/:userId` | bearer |
| POST | `/payments/order` | bearer |
| POST | `/payments/webhook` | signature |
| POST | `/payments/mock-confirm` | bearer + DEMO_MODE |
| GET | `/admin/verifications?cursor=` | admin |
| PUT | `/admin/verifications/:id` | admin |

## Rate limits

- `send-otp`: 3 per 10 minutes for each phone and IP pair.
- `verify-otp`: 10 per 10 minutes for each IP.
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
