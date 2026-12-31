# ADR 065: Process Roles and the Durable Run Queue, With PostgreSQL as the Only Coordination Medium

**Status**: Accepted
**Date**: 2026-11-12
**Decision Makers**: Architecture Review
**Related**: DEC-1539 (the product shape) · [ADR-022](./022-admin-dashboard-operational-data-console.md) (no config or topology change over HTTP) · [ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md) (one process serves one app today) · [ADR-050](./050-code-steps-run-off-the-event-loop.md) · [ADR-053](./053-database-as-a-scoped-layer-carrying-its-dialect.md) · [ADR-047](./047-e2e-architecture-in-process-binary-and-gated-ci.md) · `docs/architecture/patterns/effect-conventions.md`

---

## Context

DEC-1539 point 1 lets several processes of one binary share one PostgreSQL database, as `web` or
`worker`, with runs claimed from a durable queue. The request asks for the queue's protocol, single
firing of schedules, which per-process state must move to the database, the SQLite refusal, the
two-process E2E harness and the placement. The product owner refused an external broker.

What was verified, 2026-11-12:

- **Rate limits are the engine's own, in process memory.** Better Auth's limiter is switched off
  (`src/infrastructure/auth/better-auth/auth.ts`, `rateLimit: { enabled: false }`, "in favour of
  custom Hono middleware"). The engine's limiters are `createSlidingWindowLimiter`
  (`src/infrastructure/process/sliding-window-limiter.ts`, whose header says the `Map` "is
  process-local, so this is correct only for single-process deployments"), used by 19 modules:
  sign-in address budgets, the API IP ceiling, MCP, forms, page and form passwords, webhooks,
  approvals, credential requests, search, the anonymous AI limit, the agent and chat limits,
  telemetry and the transform cache. DEC-1539's "the sign-in and API rate limits use Better Auth's
  database store" does not describe the engine.
- **Realtime is in process.** `src/infrastructure/realtime/` publishes record changes to the
  connections of the same process; nothing there uses `LISTEN`/`NOTIFY`. `LISTEN` is used only by
  the two AI listeners, through `src/infrastructure/database/pg-notify-listener.ts` (a scoped
  `Bun.SQL` connection, `Bun.SQL#listen`; `pg` is now a dev dependency, for the specs and
  `drizzle-kit` only).
- **Other module-level state** a second process would not see (non-test files, `src/infrastructure`
  and `src/presentation/api`): the agent approval store and its continuations
  (`ai/agents/agent-approval-store.ts`, `agent-approval-store-live.ts`); the agent concurrency and
  daily token maps (`ai/agents/agent-limits.ts`, `concurrentTasks`, `tokenUsage`); the chat's held
  turns, in-flight turns, elicitations, conversation store and last-queried table
  (`presentation/api/agents/chat-*.ts`); the idempotency key store
  (`presentation/api/runtime/idempotency.ts`); the page cache (`server/cache/page-cache-service.ts`);
  run cancellation through the in-process fiber (`run-cancellation.ts`, now under
  `src/application/use-cases/automations/run/`);
  and the in-process cron scheduler (`scheduling/cron-scheduler-live.ts`, `Schedule.cron` per
  process). Formatting memos, logger flags and similar caches are correct per process.
- **Locks the engine already takes**: `FOR UPDATE` in a few PostgreSQL paths; no `SKIP LOCKED` and
  no advisory lock anywhere.

## Decision

### D1 — Roles, and what makes a process "shared"

`SOVRIUM_PROCESS_ROLE` is `all` (default), `web` or `worker`; `sovrium start --role` is the same
setting. **Shared mode is exactly role `web` or `worker`.** A process in role `all` behaves as today
(in-memory state, in-process scheduler, runs executed where they start) and is the only
single-process mode. Several web processes behind a load balancer are several `web` processes; at
least one `worker` serves them.

Every process on PostgreSQL registers in `system.processes` (id, role, binary version, config
checksum, host name, started at, last heartbeat from the database clock). Two guards follow:

- a process in role `all` that finds another live registration on the same database refuses to
  start, naming `SOVRIUM_PROCESS_ROLE`. Two `all` processes would each run the scheduler and each
  keep their own limits: a silent split brain is worse than a refused start;
- a `web` process that sees no live `worker` for 60 seconds logs a warning each minute and
  `sovrium status` shows it: queued runs are waiting for nobody.

`sovrium status` and the console's instance page read this table. Nothing writes it except the
processes themselves; no route changes it (ADR-022).

### D2 — SQLite refuses the shared roles at boot

The process environment's decoder (`src/domain/models/process-env/`) refuses
`SOVRIUM_PROCESS_ROLE` ∈ {`web`, `worker`} when the resolved dialect is SQLite (no `DATABASE_URL`,
or a SQLite one), before any database handle opens, with one message naming `DATABASE_URL`. The
check is a cross-field rule of the decoded environment, unit-tested in the domain; the CLI flag
feeds the same decoder.

### D3 — The run queue: lease columns on the run row

The queue is the existing runs table, not a second table, so a run has one row of truth. It gains
`available_at`, `lease_owner`, `lease_token` (an integer, the fencing token), `lease_expires_at`,
`claim_count` and the `config_checksum` it was enqueued under. All times come from the database's
`now()`; no process clock takes part.

| Step          | Protocol                                                                                                                                                                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enqueue       | a run is inserted `queued`, in the same transaction as the event that caused it where there is one                                                                                                                                                                                                                        |
| Claim         | `UPDATE … SET lease_owner = $me, lease_token = lease_token + 1, lease_expires_at = now() + 30 s, claim_count = claim_count + 1 WHERE id IN (SELECT id … WHERE state = 'queued' AND available_at <= now() AND config_checksum = $mine ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT $free) RETURNING id, lease_token` |
| Heartbeat     | every 10 s, `lease_expires_at = now() + 30 s WHERE id = $run AND lease_token = $token`; zero rows means the lease was lost, and the worker interrupts the run's fiber                                                                                                                                                     |
| Fencing       | every write a worker makes to the run's own rows (step results, status, outputs) carries `AND lease_token = $token`; a stale worker writes nothing                                                                                                                                                                        |
| Expiry        | no sweeper: the claim query also selects `state = 'running' AND lease_expires_at < now()`, so an expired lease is claimed like a queued run                                                                                                                                                                               |
| Shutdown      | on `SIGTERM` a worker stops claiming, lets running steps finish within the grace period, then sets `lease_expires_at = now()` on what is left, so another worker takes it at once                                                                                                                                         |
| Poison        | a run claimed three times without completing is moved to `failed` ("abandoned by three workers") and enters the existing failure roll-up                                                                                                                                                                                  |
| Back-pressure | a worker claims at most `SOVRIUM_WORKER_CONCURRENCY` minus what it holds; enqueueing never blocks; the queue depth and oldest age appear in `sovrium status`                                                                                                                                                              |
| Config skew   | a worker claims only runs enqueued under its own config checksum, so during a rolling deploy each run executes with the configuration that created it                                                                                                                                                                     |

**Delivery semantics.** Steps are checkpointed as they complete, and a re-claimed run resumes after
its last checkpoint. A step whose effect is in the engine's own database commits its checkpoint in
the same `RecordWriteUnit.inOneTransaction` as its effect: exactly once. A step with an outside
effect (HTTP, email, an outside database) is at least once, and sends
`Idempotency-Key: <run id>:<step id>` where its protocol has one. The manual states it.

**Not queued**: a run that answers an HTTP request (the `http` trigger of `PLATOPS-9`, a manual
press awaiting its result) executes in the web process that holds the request, under that
process's concurrency limit; it is still recorded as a run.

### D4 — Schedules fire once: an insert-once row per tick

Each process may evaluate schedules; the one that fires a tick is the one whose
`INSERT INTO system.schedule_fires (schedule_id, tick_at) VALUES (…) ON CONFLICT DO NOTHING
RETURNING 1` returns a row. `tick_at` is computed from the cron expression against the database's
`now()`, so two processes with skewed clocks compute the same tick and only one fires it; skew can
delay a tick, never double it. A process whose clock differs from the database's by more than five
seconds logs a warning at boot and in each heartbeat. Fire rows older than the run retention are
removed by the existing retention sweep.

Refused: an advisory lock (`pg_try_advisory_lock`) is held by a session, and a pooled connection is
not one process's session; it leaves no record either.

### D5 — State that moves, and how

Two of DEC-1539 point 1's premises are corrected here: the limits are the engine's own and
in-memory (not Better Auth's store), and realtime is in-process today (`LISTEN`/`NOTIFY` is used
only by the AI listeners). Each kind of state gets a port with an in-memory adapter (role `all`,
today's behaviour) and a PostgreSQL adapter (shared mode):

| State                                             | Shared-mode medium                                                                                                                                                                                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rate limits (all 19 users of the limiter)         | an `UNLOGGED` table of counters per (domain, key, window bucket), incremented with one `INSERT … ON CONFLICT DO UPDATE … RETURNING`, a two-bucket sliding approximation. The limiter interface becomes effectful, which changes its 19 call sites |
| Idempotency keys                                  | a table keyed by (caller, key), with the stored answer; the existing size limits                                                                                                                                                                  |
| Realtime fan-out and cache invalidation           | `pg_notify` on one channel after commit, carrying ids only (table, record, change kind, sequence; under 8,000 bytes); each web process re-reads per subscriber under that subscriber's permissions. Listened to through `pg-notify-listener.ts`   |
| Run cancellation                                  | a `cancel_requested_at` on the run row plus a notification; the worker holding the lease interrupts the fiber                                                                                                                                     |
| Agent approvals, elicitations, held chat turns    | the decision is stored and notified; the process holding the fiber (and the stream) resumes it. A turn stays in the process that streams it; only decisions travel                                                                                |
| Agent concurrency and daily token budget          | counters in a table, incremented atomically                                                                                                                                                                                                       |
| Page cache                                        | stays per process, invalidated by the notification above                                                                                                                                                                                          |
| The cron scheduler                                | stays per process, guarded by D4                                                                                                                                                                                                                  |
| Memos, formatters, logger state, telemetry dedupe | stay per process: correct per process by construction                                                                                                                                                                                             |

### D6 — What is environment and what is schema

Environment only: `SOVRIUM_PROCESS_ROLE`, `SOVRIUM_WORKER_CONCURRENCY` (default 4). The lease
duration (30 s), heartbeat (10 s), poison threshold (3) and skew warning (5 s) are constants, not
settings. Nothing enters the app schema. No route creates, stops or reassigns a process, and a
worker opens no listening port: it serves no HTTP and its health is its heartbeat row.

### D7 — Placement

| Piece                                                                                           | Home                                                                                            |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| The role and its SQLite rule                                                                    | `src/domain/models/process-env/process-role.ts`                                                 |
| Ports: run queue, schedule fires, shared limiter, process registry, cross-process signals       | `src/application/ports/services/`                                                               |
| Process registry and role wiring                                                                | `src/infrastructure/process/`                                                                   |
| Queue and lease adapters                                                                        | `src/infrastructure/automations/`                                                               |
| Schedule fire guard                                                                             | `src/infrastructure/scheduling/`                                                                |
| Realtime notification bridge                                                                    | `src/infrastructure/realtime/`                                                                  |
| Tables (`system.processes`, `system.schedule_fires`, the limiter, idempotency, the run columns) | one Drizzle migration on both dialects (SQLite carries the tables unused, so the schema is one) |

### D8 — The E2E harness for two processes

A fixture `specs/fixtures/process-group.ts` boots N processes of the same source or binary
(`SOVRIUM_E2E_BINARY` honoured) on one PostgreSQL database of the existing fixture, each with its
role; only `web` processes get a port. Readiness is a `web` process's health answer plus a live
`worker` row in `system.processes`. Teardown kills by PID, never by pattern. The specs carrying it
skip on SQLite and are few: claim and resume after a killed worker, a schedule fired once by two
processes, a rate limit shared by two `web` processes, a realtime event crossing processes, the
SQLite refusal. A killed worker's runs reappear within one lease period, which bounds those
specs' duration.

## Gates

| Gate                                                 | Enforces                                                                                                                                                                                                                                                   | Exists?       | Built in                  |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------- |
| `Process-Local State Census` (drift check)           | D5: every module-scope `Map`, `Set`, `WeakMap`, mutable `let` and `Ref.make` in `src/infrastructure`, `src/application`, `src/presentation/api` is listed as `per-process` (with a reason) or `shared` (naming its port); a new one fails until classified | must be built | `PLATOPS-1`, first commit |
| Unit tests of the SQLite rule                        | D2                                                                                                                                                                                                                                                         | must be built | `PLATOPS-1`               |
| Lease protocol tests against PostgreSQL              | D3: claim, heartbeat loss, fencing, expiry, poison                                                                                                                                                                                                         | must be built | `PLATOPS-1`               |
| Two-process E2E specs                                | D1, D3, D4, D5                                                                                                                                                                                                                                             | must be built | `PLATOPS-1`               |
| `Effect Runtime Drift`, the `sovrium/*` Effect rules | the new layers follow E1 to E6                                                                                                                                                                                                                             | exist         | (none needed)             |

## Intake

None. PostgreSQL, Bun's SQL client and the `pg` client already present carry everything.

## Consequences

- The limiter interface becomes effectful at 19 call sites; that is the largest single change of
  `PLATOPS-1`, and it can land first, behind the in-memory adapter, with no behaviour change.
- Role `all` is unchanged for every existing deployment; the only new refusal is a second `all`
  process on the same PostgreSQL database, which was already a broken configuration.
- A run with outside effects is at least once in shared mode; the manual must say which steps send
  an idempotency key.

## Alternatives refused

- **An external broker** (Redis, NATS, a queue service): refused by the product owner; one more
  service to run, against the minimal-dependency principle.
- **Advisory locks for schedules**: session-bound, unauditable.
- **Detecting other processes dynamically and switching modes**: state would have to migrate
  between adapters mid-flight; a declared role is decided once, at boot.
- **Sticky sessions for chat and approvals**: an infrastructure requirement the engine cannot see
  or check; decisions travel through the database instead.

## Order of the first slice

The census and the ports with in-memory adapters come first (no
behaviour change), then the migration, the registry, the queue, the schedule guard and the
notification bridge, then the shared adapters behind the role. DEC-1539 point 1 reads as D5 states.

## Review

**Review date**: 2027-05-12, or after the first deployment runs more than one process, whichever comes first.
