# Account Erasure Scheduler & `purge-due` Trigger Gate

## Overview

**Purpose**: GDPR Art. 17 ("right to erasure") scheduled hard-delete of accounts past their grace window
**Layer**: Infrastructure (scheduling) + Presentation (HTTP trigger gate)
**Files**:

- `src/infrastructure/database/account-purge.ts` — `purgeDueAccounts()` sweep logic
- `src/infrastructure/scheduling/register-account-purge.ts` — production cron registration
- `src/presentation/api/auth/account-routes.ts` — `POST /api/account/purge-due` test trigger (gated)

## Erasure model

`POST /api/account/delete { confirm: true }` schedules an erasure 7 days out
(`scheduledErasureAt = now + 7 days`). It does **not** delete immediately. After
the grace window elapses, `purgeDueAccounts()` physically removes (`DELETE FROM`,
never a `deleted_at` tombstone) every personal-data row for each due account.

## Production scheduler

`purgeDueAccounts()` is only a function — nothing fires it on its own. The
production erasure path is a recurring cron registered at server startup:

- `registerAccountPurgeScheduler(app)` is called from `createServer` (after the
  HTTP server binds, alongside `registerCronAutomations`).
- It arms `purgeDueAccounts()` on the live `CronScheduler` with the expression
  `0 * * * *` — **hourly**. Erasure grace windows are measured in days, so an
  hourly sweep keeps worst-case latency under an hour with negligible load.
- It never blocks startup, tolerates a missing/empty database (the
  `SELECT ... FROM auth.user` returns no due rows and the sweep is a no-op), and
  absorbs every error after logging so the timer re-arms on the next tick.
- The job id is stable (`account-purge-due`) so config reload is idempotent.

Without this wiring a confirmed deletion would schedule an erasure date that
nothing ever acts on — the personal data would survive indefinitely, silently
breaching Art. 17.

## The `purge-due` HTTP route is gated

`POST /api/account/purge-due` exists **only** as a deterministic trigger for the
E2E specs (the cron above is the production path). Because the sweep is
destructive and operates on every due account — not just the caller — it must
never be reachable by an anonymous internet client.

The route is gated by an internal shared secret:

| Env var                    | Header                       | Behaviour                                                     |
| -------------------------- | ---------------------------- | ------------------------------------------------------------- |
| `INTERNAL_SCHEDULER_TOKEN` | `X-Internal-Scheduler-Token` | Route runs the purge only when the header matches the env var |

- **Unset** (the production default) → the route returns `404` for every
  request. Production never sets the env var, so the route is unreachable —
  there is no production attack surface.
- **Set** → the caller must present a matching `X-Internal-Scheduler-Token`
  header. A missing or wrong token also returns `404`.

A `404` (not `401`/`403`) is deliberate: it does not confirm the route exists,
consistent with the anti-enumeration posture of the rest of `account.ts`. The
token comparison is constant-time to avoid leaking length or a matching prefix
through response timing.

## `INTERNAL_SCHEDULER_TOKEN`

| Property    | Value                                                                 |
| ----------- | --------------------------------------------------------------------- |
| Set in      | E2E harness only (`specs/fixtures/server.ts`)                         |
| Production  | **Unset** — leave it unset; the cron is the production erasure path   |
| Test value  | `TEST_INTERNAL_SCHEDULER_TOKEN` in `specs/fixtures/test-constants.ts` |
| Consumed by | `handlePurgeDue` in `src/presentation/api/auth/account-routes.ts`     |

The account-deletion E2E specs send the matching header on every
`POST /api/account/purge-due` call; `API-ACCOUNT-DELETE-012` asserts that a
request without (or with a wrong) token is rejected `404` and that no purge runs.

## Why a shared-secret token (not admin-only / not test-only registration)

- **Admin-only** would force every spec to drive an admin sign-in round-trip
  before triggering the purge — more fragile, and admin accounts are
  themselves erasable, complicating the deletion specs.
- **Registering the route only when `NODE_ENV !== 'production'`** also works,
  but a header-checked shared secret is a strictly tighter gate (defence in
  depth) and keeps the route's existence independent of `NODE_ENV` plumbing.
- The shared-secret token leaves **zero production attack surface** (env var
  unset → route is `404`).
- **This is deliberately not a general pattern to copy.** An earlier revision of
  this line justified the design by pointing at `MCP_TOKEN_ADMIN` as an existing
  precedent; that precedent has since been retired, and with `MCP_ENABLED=true`
  a still-set `MCP_TOKEN_*` now refuses the boot outright
  (`validateMcpEnv` in `src/domain/models/process-env/mcp.ts`). MCP dropped static
  tokens because they carry **no user identity**, so per-user authorization
  could never run for a token-authenticated caller — which is precisely why the
  gate is acceptable _here_: this route authorizes nobody and performs one
  fixed, user-agnostic job. A surface that must attribute a caller wants an API
  key, not this.
