# Rate Limits

> The request limits every instance applies, who counts as one caller, the variables that tune them, and how a reverse proxy changes the address counted.

Sovrium limits requests per caller on every sensitive route and answers `429 Too Many Requests`, with `Retry-After`, past the limit. Most instances only tune two budgets:

```bash
API_IP_RATE_LIMIT=6000   # requests per minute from one address, e.g. an office behind one IP
RATE_LIMIT_WRITES=300    # record writes per minute per caller
```

## The limits

| Endpoint                                                                                                                                                                                                                                                   | Limit per caller | Window |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------ |
| All `/api/*`, the MCP endpoint, and page / `.md` / `/_admin` requests carrying a credential (per address, ahead of every session lookup; on the MCP endpoint, requests carrying a valid OAuth token are counted against their person's MCP budget instead) | 1200 requests    | 60 s   |
| `POST /api/auth/sign-in/email`                                                                                                                                                                                                                             | 20 attempts      | 60 s   |
| `POST /api/auth/sign-up/email`                                                                                                                                                                                                                             | 20 attempts      | 60 s   |
| `POST /api/auth/request-password-reset`                                                                                                                                                                                                                    | 10 attempts      | 60 s   |
| `POST /api/auth/two-factor/verify-totp`                                                                                                                                                                                                                    | 30 attempts      | 60 s   |
| `POST /api/auth/two-factor/verify-otp`                                                                                                                                                                                                                     | 30 attempts      | 60 s   |
| `POST /api/auth/two-factor/verify-backup-code`                                                                                                                                                                                                             | 30 attempts      | 60 s   |
| `POST /api/auth/oauth2/register`                                                                                                                                                                                                                           | 20 requests      | 60 s   |
| `POST /api/auth/sign-in/magic-link`                                                                                                                                                                                                                        | 5 requests       | 60 s   |
| `POST /api/auth/email-otp/send-verification-otp`                                                                                                                                                                                                           | 3 requests       | 60 s   |
| `POST /api/auth/email-otp/request-password-reset`                                                                                                                                                                                                          | 3 requests       | 60 s   |
| `POST /api/auth/forget-password/email-otp`                                                                                                                                                                                                                 | 3 requests       | 60 s   |
| `POST /api/auth/send-verification-email`                                                                                                                                                                                                                   | 3 requests       | 60 s   |
| `POST /api/auth/change-email`                                                                                                                                                                                                                              | 3 requests       | 60 s   |
| `POST /api/auth/admin/invite-user`                                                                                                                                                                                                                         | 10 requests      | 60 s   |
| `POST /api/auth/device/code`                                                                                                                                                                                                                               | 20 requests      | 60 s   |
| `GET /api/auth/passkey/generate-authenticate-options`                                                                                                                                                                                                      | 30 requests      | 60 s   |
| OAuth sign-in endpoints naming a metadata-document client nobody connected yet, per address                                                                                                                                                                | 10 requests      | 60 s   |
| The same, per origin of the client's document address                                                                                                                                                                                                      | 10 requests      | 60 s   |
| The same, for the whole server                                                                                                                                                                                                                             | 60 requests      | 60 s   |
| `GET /api/tables`, `GET /api/tables/*`, a visitor who is not signed in (per address)                                                                                                                                                                       | 100 requests     | 60 s   |
| `GET /api/tables`, `GET /api/tables/*`, a signed-in person                                                                                                                                                                                                 | 600 requests     | 60 s   |
| Every request to `/api/tables*` made with an API key (per key)                                                                                                                                                                                             | 300 requests     | 60 s   |
| `POST`, `PATCH`, `PUT` and `DELETE` on `/api/tables/*` (one budget for every record write)                                                                                                                                                                 | 120 requests     | 60 s   |
| `GET /api/activity`, `/api/activity/*`                                                                                                                                                                                                                     | 60 requests      | 60 s   |
| `POST /api/auth/admin/*`                                                                                                                                                                                                                                   | 10 requests      | 1 s    |

Each endpoint counts separately, in a sliding window. The limits live in memory and reset when the server restarts. For stricter caps, add a limiter at your reverse proxy.

## Tune them

| Variable                    | Sets                                              |
| --------------------------- | ------------------------------------------------- |
| `RATE_LIMIT_WINDOW_SECONDS` | The 60-second window of every row above, together |
| `API_IP_RATE_LIMIT`         | The per-address ceiling, first row                |
| `RATE_LIMIT_WRITES`         | The record-write budget                           |
| `RATE_LIMIT_READS`          | A signed-in person's record reads                 |

Each takes a whole number above zero; anything else stops the start, naming the variable. The other caps, and the one-second admin window, are fixed.

## Who counts as one caller

- **Record routes** (`/api/tables*`) count an API key by key, a signed-in person by user, and a visitor by address. People behind one proxy each keep their own budget.
- **Every other route** counts by address.
- An IPv6 client counts by its /64, and an IPv4-mapped address as its IPv4 address.

### The per-address ceiling

The first row is one budget for every API route, counted per address before any session lookup, even for signed-in callers.

Raise it when many people reach the app from one address: twenty people behind one office IP share 1200 requests a minute, and a grid page alone makes a few dozen. Allow about 150 per person working at the same time from that address.

:::details What the per-address ceiling counts

- Every API route except the health check, the form routes of an app with sign-in, and the MCP endpoint wherever `MCP_MOUNT_PATH` mounts it, except its requests carrying a valid OAuth token.
- A page, `.md` twin or console request when it carries a session cookie, `Authorization` or `x-api-key`.
- A page that reads the app's data (a table, one of its views or a system source), once, signed in or not, unless the page cache serves it. Past the ceiling it gets `429` with `Retry-After` before anything is read; the reads the page then makes spend nothing more.
- Not counted: the pages `sovrium build` writes, and a page that reads no data and carries no credential.
- Every short-link request (`/l/{slug}`, its QR code and password prompt) and every design-system share link (`/s/design-system/{token}`).

:::

### Record writes

Creates, updates and deletes under `/api/tables/*` share one budget. A batch request counts as one write, whatever it carries, so send bulk changes through the batch endpoints. A page that hits the limit tells its reader how many seconds to wait.

A table with `create: all` also limits anonymous creates like a public form: 10 per address and 1000 per table every 60 seconds.

### Analytics beacons

`POST /api/analytics/collect` and `POST /api/analytics/click` each accept 120 requests per address every 60 seconds, counted separately. Past that, they still answer `204` and store nothing, so a visitor's page shows no error. No variable changes these two numbers.

## Mail and one-time codes

Every route that mails an address the caller names is limited per route, and a request past the limit sends nothing. On top of that, sign-in and recovery mails (magic link, one-time code, reset link or code, verification resend) share **five per address per window**, whichever route or client asked.

Ten wrong one-time codes for one address in fifteen minutes lock that address: the next attempt is refused, even with the right code, with `429` and `code: "TOO_MANY_CODE_ATTEMPTS"`. A right code clears the count. Anyone who knows the address can trigger the lock, so keep a password or passkey for the accounts that matter.

:::details Other limits worth knowing

- `POST /api/auth/oauth2/register` is for administrators: anyone else gets `401`. Claude needs no registration while `MCP_ENABLED=true`: it identifies itself by its metadata document. To let a client that registers itself do so before anyone signs in, set `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true`.
- With anonymous registration open, each server process accepts at most 60 registrations without a session per window, from every address together, beside the 20 per address; past that the answer is `429`. Only a registration that stores a client counts toward the 60: a request refused as malformed counts only toward its address's 20. An administrator's registrations are not counted. A client registered without a session that nobody connects is deleted by the daily sweep after 24 hours; if it comes back later, it registers again.
- Device codes and passkey options create a row without a session, so they are limited per address. Unused rows are deleted daily at 03:30 in `SOVRIUM_TIMEZONE`.
- A client that names itself by the https address of its metadata document is fetched before anyone signs in. Until someone connects it, each address may name 10 such clients a minute, each origin 10, and the whole server 60; past that the answer is `429`. A client people have connected is never held back by these limits.
- A client nobody connected within an hour is deleted by the same daily sweep, and stored again from its document the next time someone uses it. If a connected client's document host stops answering, the client keeps working for 24 hours.
- The admin window is one second, sized for dashboard polling. Admin routes rely on their session check, not this limit, against brute force.
- An invitation counts against both its own limit and the admin limit.

:::

## Behind a reverse proxy

Set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the server, and no higher:

```bash
TRUSTED_PROXY_HOPS=1
```

The client address is then the `X-Forwarded-For` entry that many from the right. With the default `0`, forwarded headers are ignored and everyone shares the proxy's address. A higher count lets a client forge its address. The same setting decides whether `X-Forwarded-Host` and `X-Forwarded-Proto` build links when `BASE_URL` is unset, so set `BASE_URL` as well.

:::details A proxy that sends one client-address header

A proxy that writes the address into a single header is named in `TRUSTED_CLIENT_IP_HEADER` (`CF-Connecting-IP`, `X-Real-IP`, `Fly-Client-IP`), which then replaces the chain. It needs `TRUSTED_PROXY_HOPS` set, or the start stops. Send every request through that proxy, since the header is read on each one. Without it, `X-Real-IP`, `CF-Connecting-IP` and `Forwarded` are never read, and a malformed or short chain falls back to the connection's address.

:::

## Related reading

- **Security Hardening**: headers, CSRF and the other platform defences.
- **Environment Variables**: every variable Sovrium reads.
- **API Keys**: what a key may do.
