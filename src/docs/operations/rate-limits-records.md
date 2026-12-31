# Rate Limits on Records and Pages

> How many record reads and writes, page loads, activity and admin requests one caller may make, and what the per-address ceiling counts.

Use when the person asks: "my bulk update hits the limit", "the dashboard refresh gets 429", "a public form is being spammed", "do analytics beacons get blocked?".

## Operation

No operation ships for this: set the variables in **Environment Variables: Rate Limits and Export Sizes**, then restart.

## Config

```bash
RATE_LIMIT_WRITES=300   # record writes per window per caller (default 120)
RATE_LIMIT_READS=1200   # a signed-in person's record reads (default 600)
```

## The limits, per 60 seconds unless said

- `GET /api/tables`, `GET /api/tables/*`, a visitor who is not signed in (per address): 100 requests.
- The same, a signed-in person: 600 requests.
- Every request to `/api/tables*` made with an API key (per key): 300 requests.
- `POST`, `PATCH`, `PUT` and `DELETE` on `/api/tables/*`: 120 requests, one budget for every record write.
- `GET /api/activity`, `/api/activity/*`: 60 requests.
- `POST /api/auth/admin/*`: 10 requests per 1 second, sized for dashboard polling. Admin routes rely on their session check, not this limit, against brute force.

## Constraints on writes

- Creates, updates and deletes under `/api/tables/*` share one budget. A batch request counts as one write, whatever it carries, so send bulk changes through the batch endpoints.
- A page that hits the limit tells its reader how many seconds to wait.
- A table with `create: all` also limits anonymous creates like a public form: 10 per address and 1000 per table every 60 seconds.
- `POST /api/analytics/collect` and `POST /api/analytics/click` each accept 120 requests per address every 60 seconds, counted separately. Past that, they still answer `204` and store nothing, so a visitor's page shows no error. No variable changes these two numbers.

## What the per-address ceiling counts

- Every API route except the health check, the form routes of an app with sign-in, and the MCP endpoint wherever `MCP_MOUNT_PATH` mounts it, except its requests carrying a valid OAuth token.
- A page, `.md` twin or console request when it carries a session cookie, `Authorization` or `x-api-key`.
- A page that reads the app's data (a table, one of its views or a system source), once, signed in or not, unless the page cache serves it. Past the ceiling it gets `429` with `Retry-After` before anything is read; the reads the page then makes spend nothing more.
- Every short-link request (`/l/{slug}`, its QR code and password prompt) and every design-system share link (`/s/design-system/{token}`).
- Not counted: the pages `sovrium build` writes, and a page that reads no data and carries no credential.

## Prove it live

With the defaults, a caller's 121st record write within 60 seconds answers `429` with `Retry-After`; one batch request spends one write, whatever it carries.
