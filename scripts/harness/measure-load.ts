/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Scheduled load tier — throughput and tail latency under concurrency.
 *
 * WHAT GAP THIS FILLS
 * -------------------
 * Performance is already gated where it is DETERMINISTIC:
 * `Performance Budget Drift` gates client payload bytes and per-library
 * duplication, and four E2E specs pin per-request query counts through the
 * `X-Sovrium-Db-Queries` seam. Every one of those measures a SINGLE request.
 * Nothing measures what happens when N of them arrive at once — which is where
 * a shared connection pool starves and where SQLite's WAL serialises writers.
 *
 * WHY IT GATES NOTHING
 * --------------------
 * A wall-clock threshold on a shared machine fails on the machine's mood, gets
 * muted, and is then worse than absent. So this exits 0 on any successful
 * measurement and produces a RANKED TARGET LIST; only a harness failure (a dialect
 * that could not be measured at all) is non-zero.
 *
 * Setting a threshold needs the harness's run-to-run spread on the machine first:
 * one set from a single run reaches the muted-gate failure mode too.
 *
 * WHY WEEKLY, AND WHY THE SCHEDULE IS NOT THE POINT
 * -------------------------------------------------
 * Every run competes with CI for the runner. A cadence would only pay for
 * itself if the signal improved with more data points — and it does not,
 * because cross-run trending is invalid here (see `load-statistics.ts`). The
 * value is in an on-demand run before a hardening session, via
 * `workflow_dispatch`. The weekly schedule exists to keep the HARNESS from
 * rotting: a load rig that only runs when someone remembers it is a rig that
 * has silently broken by the time it is needed. Weekly is the cheapest cadence
 * that proves it still boots both dialects and still measures.
 *
 * WHY NO LOAD-TESTING DEPENDENCY
 * ------------------------------
 * `autocannon`, `artillery` and `k6` are all absent from this repo. What they
 * add over the ~60 lines of {@link runScenario} is connection pooling strategy,
 * multi-core workers and a reporting format — none of which changes a
 * within-run ranking, and all of which would be a new dependency on the
 * supply-chain surface for a job that gates nothing. Bun's `fetch` and a
 * bounded client loop are enough. Playwright is the wrong shape entirely: it
 * drives browsers, and a browser per virtual client measures Chromium.
 *
 * USAGE
 *   bun run scripts/harness/measure-load.ts [--clients N] [--duration-ms N]
 *                                        [--json-out path] [--summary-out path]
 *                                        [--dialects sqlite,postgres]
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scope from 'effect/Scope'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, start } from '../lib/effect/command-service'
import { waitForBanner, waitForReady } from '../lib/server-boot'
import { LOAD_APP_SCHEMA } from './load-app'
import {
  renderMarkdownReport,
  summarizeScenario,
  type Dialect,
  type Sample,
  type ScenarioResult,
} from './load-statistics'

/**
 * The scenario every other scenario is measured against. It touches no
 * database, so its tail is the box plus the HTTP runtime and nothing else —
 * which is exactly what has to be divided out for a ranking to survive steal.
 * Without this control arm you cannot tell a slow endpoint from a slow minute.
 */
const BASELINE_SCENARIO = 'health (no DB)'

/**
 * 24 distinct simulated users. Concurrency here is the CLIENT COUNT, not the
 * per-client rate: each client is boxed into its own 100-per-window bucket
 * (see {@link provisionClients}), so the only way to raise offered load is to
 * add users — exactly as in a real deployment.
 */
const DEFAULT_CLIENTS = 24
const DEFAULT_DURATION_MS = 5000

/**
 * Minimum gap between one client's requests: ~90 req/s, against a cap of 100
 * per `RATE_LIMIT_WINDOW_SECONDS` (set to 1 s for this harness). The 10%
 * headroom absorbs the sliding window's edge effects; without it the run ends
 * in 429s and measures the limiter instead of the database.
 */
const CLIENT_SLOT_MS = 11

/**
 * Above this share of failed requests, a scenario is not a measurement.
 *
 * THIS IS THE CANARY, AND IT IS THE WHOLE REASON AN UNATTENDED RUN CAN BE
 * TRUSTED. Three separate mechanisms have to keep working for the numbers to
 * mean anything — the simulated per-client IP, the per-client session, and the
 * pacing — and each one, when it broke during development, produced a
 * *plausible, flattering* result rather than an obvious failure: a limiter
 * returning 429 and an auth layer returning 401 are both very fast, so
 * throughput went UP and latency went DOWN as the measurement became worthless.
 * A report-only artifact with no canary silently stops measuring; this gate is
 * what makes a weekly unattended run either valid or loudly broken. It is a
 * correctness assertion, not a performance threshold, so it is legitimate on a
 * box whose wall-clock numbers cannot be thresholded.
 */
const MAX_ERROR_RATE = 0.02
/** Long enough for a cold Postgres template + migrations on a loaded runner. */
const BOOT_TIMEOUT_MS = 120_000

interface BootedServer {
  readonly url: string
  readonly cleanup: () => void
}

/**
 * One simulated user: a pinned apparent IP and the session issued to it.
 *
 * Both halves are mandatory and neither is optional decoration — see
 * {@link provisionClients} for the two measured constraints that force this
 * shape.
 */
interface LoadClient {
  readonly ip: string
  readonly cookie: string
}

interface Scenario {
  readonly name: string
  /** One request. Returns the HTTP ok-ness; throwing counts as an error too. */
  readonly request: (baseUrl: string, client: LoadClient, n: number) => Promise<boolean>
}

/** Parse `--flag value` pairs. Unknown flags are a hard error, never ignored. */
const parseArgs = (argv: readonly string[]): Record<string, string> => {
  const known = new Set(['--clients', '--duration-ms', '--json-out', '--summary-out', '--dialects'])
  const out: Record<string, string> = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (!flag || !known.has(flag) || value === undefined) {
      throw new Error(
        `Unrecognised argument: ${flag ?? '(missing)'}. Known: ${[...known].join(' ')}`
      )
    }
    out[flag] = value
  }
  return out
}

/**
 * Boot Sovrium via the CLI on an OS-assigned port.
 *
 * Mirrors `scripts/harness/design-review.ts` — the in-tree precedent for a
 * `scripts/` file that boots a server — rather than importing
 * `specs/fixtures/`, which would couple the measurement to the Playwright
 * fixture surface and drag in Mailpit/MinIO/AI-mock wiring this has no use for.
 *
 * The child is started through `CommandService.start` (SC2) rather than a raw
 * process spawn: `start` is the primitive for a long-lived child, binding it to
 * a `Scope` whose release sends SIGTERM then SIGKILL. That scope has to
 * OUTLIVE this function — the process keeps running through
 * `provisionClients` and every `runScenario` call in `measureDialect`, none of
 * which are Effect — so a `Scope` is created and held open here explicitly
 * (`Scope.make()`), the child is started INTO it (`Effect.provideService`),
 * and `cleanup()` closes it. This is the manual equivalent of `Effect.scoped`
 * for a resource whose lifetime spans a plain async/await boundary rather than
 * a single Effect computation — nothing about the MEASURED region below
 * changes shape or timing.
 */
const bootServer = async (dialect: Dialect, databaseUrl: string | null): Promise<BootedServer> => {
  const lockDir = mkdtempSync(join(tmpdir(), 'sovrium-load-lock-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'sovrium-load-data-'))
  const scope = await Effect.runPromise(Scope.make())

  const cleanup = (): void => {
    // Fire-and-forget, matching the original's non-blocking signal-and-return:
    // the caller does not wait for the process to actually exit, only for the
    // signal to be sent.
    Effect.runFork(Scope.close(scope, Exit.succeed(undefined)))
    rmSync(lockDir, { recursive: true, force: true })
    rmSync(dataDir, { recursive: true, force: true })
  }

  try {
    const child = await Effect.runPromise(
      start(['bun', 'run', 'src/cli/index.ts'], {
        env: {
          ...process.env,
          NODE_ENV: 'development',
          APP_SCHEMA: JSON.stringify(LOAD_APP_SCHEMA),
          PORT: '0',
          // Pin the bind address. Left unset, the server binds `localhost`, which on
          // macOS resolves to IPv6 `::1` first — so it prints
          // `→ http://localhost:<port>` and every request to `127.0.0.1:<port>` fails to
          // connect. Pinning is better than following the banner's spelling, because the
          // load loop must know it is measuring one stack and not a resolver.
          HOSTNAME: '127.0.0.1',
          SOVRIUM_LOCK_DIR: lockDir,
          SOVRIUM_DATA_DIR: dataDir,
          AUTH_SECRET: 'load-tier-secret-at-least-32-characters',
          // Declare one proxy hop so the synthetic `X-Forwarded-For` this harness
          // sends is honoured — see `syntheticClientIp`. This mirrors the real
          // deployment topology (Caddy / Scalingo in front of the binary), and it
          // is the ONLY way to reach the database from a single machine: see the
          // rate-limiter note on `syntheticClientIp`.
          TRUSTED_PROXY_HOPS: '1',
          // Shrink the limiter's window so a residual bucket drains in a second
          // rather than a minute. Belt-and-braces behind the per-request IP.
          RATE_LIMIT_WINDOW_SECONDS: '1',
          // Zero-config SQLite when unset; an explicit URL selects Postgres.
          ...(databaseUrl === null ? {} : { DATABASE_URL: databaseUrl }),
        },
        // This function reads the listen banner out of the piped streams, so
        // they must not be inherited (`start`'s own default).
        inherit: false,
      }).pipe(Effect.provideService(Scope.Scope, scope), Effect.provide(CommandServiceLive))
    )
    // Readiness is read off the banner, then `/api/health`: the banner is
    // printed by the process, not the socket, and a failed or cold first
    // request landing inside the measured window would show up in the p99,
    // which is the number the whole report ranks on.
    const url = await waitForBanner(child, dialect, BOOT_TIMEOUT_MS)
    await waitForReady(url, dialect)
    return { url, cleanup }
  } catch (error) {
    cleanup()
    throw error
  }
}

/**
 * Per-request deadlines (SC3).
 *
 * Three scales, because three different things go wrong:
 *
 *   - `READY_POLL_TIMEOUT_MS` (`scripts/lib/server-boot.ts`) bounds ONE
 *     readiness probe. The loop around it already has a 30 s budget, but
 *     without a per-attempt deadline a single connect that hangs consumes the
 *     whole of it and the harness reports "never became ready" for a server
 *     that was in fact fine.
 *   - `PROVISION_TIMEOUT_MS` bounds sign-up, which runs BEFORE the measured
 *     window and so costs the report nothing.
 *   - `SCENARIO_TIMEOUT_MS` bounds a MEASURED request, and is deliberately far
 *     above any plausible p99 (the whole report ranks on p99, and a deadline
 *     near it would silently truncate the tail it exists to measure). It is a
 *     runaway-catcher: at 30 s the request is not slow, the server is wedged.
 */
const PROVISION_TIMEOUT_MS = 15_000
const SCENARIO_TIMEOUT_MS = 30_000

/**
 * Provision one distinct simulated user per virtual client, each pinned to its
 * own apparent IP.
 *
 * THE TWO CONSTRAINTS THAT FORCE THIS SHAPE
 * -------------------------------------------------------------------
 * 1. **`/api/tables/*` is capped at 100 requests per window PER IP.** The
 *    window is env-overridable (`RATE_LIMIT_WINDOW_SECONDS`); the count is a
 *    constant in `src/presentation/api/auth/auth-route-utils.ts` and is not.
 *    One load generator sharing one bucket therefore cannot reach the database
 *    at all — it measures the limiter, and a limiter refusing work reads like
 *    a fast database.
 * 2. **Sessions are bound to the client IP.** A session issued to `10.0.0.7`
 *    answers 200 from `10.0.0.7` and **401** from `10.0.0.9`. So rotating IPs
 *    across a single session — the obvious fix for (1) — turns every request
 *    into a 401 instead.
 *
 * Together they mean concurrency has to be assembled from N distinct
 * (identity, address) pairs, each staying inside its own bucket. That is not a
 * trick: it is what a real N-user deployment behind a proxy looks like, which
 * is why the harness sets `TRUSTED_PROXY_HOPS=1` rather than trying to defeat
 * the control. Forwarding headers are correctly untrusted by default
 * (`TRUSTED_PROXY_HOPS` defaults to 0, and `resolveClientAddress` reads
 * the chain from the RIGHT), so this only works because the harness opts its
 * OWN server into one declared hop.
 *
 * Provisioning happens before the measured window, so no sign-up cost lands in
 * a latency sample.
 */
const provisionClients = async (baseUrl: string, count: number): Promise<readonly LoadClient[]> => {
  const clients: LoadClient[] = []
  for (let i = 0; i < count; i += 1) {
    const ip = syntheticClientIp(i)
    const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      signal: AbortSignal.timeout(PROVISION_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({
        email: `load-${Date.now()}-${i}@example.com`,
        password: 'load-tier-password-123',
        name: `Load Client ${i}`,
      }),
    })
    if (!response.ok) {
      throw new Error(
        `sign-up for client ${i} (${ip}) failed (${response.status}): ` +
          `${(await response.text()).slice(0, 300)}`
      )
    }
    const setCookie = response.headers.get('set-cookie')
    if (!setCookie) {
      throw new Error(`sign-up for client ${i} returned no set-cookie; it cannot authenticate`)
    }
    clients.push({ ip, cookie: setCookie.split(';')[0] as string })
  }
  return clients
}

/**
 * A distinct simulated client IP per request.
 *
 * THIS IS LOAD-BEARING. `/api/tables/*` sits behind a per-IP burst limiter —
 * `GET:/api/tables/*` and its siblings are capped at **100 requests per
 * window** in `src/presentation/api/auth/auth-route-utils.ts`. The WINDOW is
 * env-overridable via `RATE_LIMIT_WINDOW_SECONDS`; the **count is not**. So a
 * load generator running from one machine shares one bucket and is throttled
 * long before any pool, lock or index is touched.
 *
 * Sending a distinct IP per request is not a bypass of a security control; it
 * is a reproduction of the topology the control was designed for. Sovrium runs
 * behind a proxy (Caddy, Scalingo) with `TRUSTED_PROXY_HOPS` set, and real
 * traffic arrives from many addresses. Forwarding headers are correctly
 * IGNORED by default (`TRUSTED_PROXY_HOPS` defaults to 0, and
 * `resolveClientAddress` reads the chain from the RIGHT), so this only
 * works because the harness opts its own server into one declared hop.
 *
 * What it costs: this tier therefore measures the app and the database, NOT
 * the abuse control. The limiter's own behaviour under load is a different
 * measurement and is deliberately out of scope here.
 */
const syntheticClientIp = (n: number): string => {
  const i = Math.abs(n) % 16_777_216
  return `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`
}

const SCENARIOS: readonly Scenario[] = [
  {
    // The control arm. Must stay free of any database access, or the ranking
    // loses the only thing that divides the box's noise out.
    name: BASELINE_SCENARIO,
    request: async (baseUrl, client) =>
      (
        await fetch(`${baseUrl}/api/health`, {
          headers: { 'x-forwarded-for': client.ip },
          signal: AbortSignal.timeout(SCENARIO_TIMEOUT_MS),
        })
      ).ok,
  },
  {
    name: 'list records (read)',
    request: async (baseUrl, client) =>
      (
        await fetch(`${baseUrl}/api/tables/1/records`, {
          headers: { cookie: client.cookie, 'x-forwarded-for': client.ip },
          signal: AbortSignal.timeout(SCENARIO_TIMEOUT_MS),
        })
      ).ok,
  },
  {
    // The dialect-discriminating one. SQLite serialises writers behind WAL plus
    // a busy-timeout; Postgres does not. If any row in this report earns the
    // run, it is this one.
    name: 'create record (write)',
    request: async (baseUrl, client, n) => {
      const response = await fetch(`${baseUrl}/api/tables/1/records`, {
        method: 'POST',
        signal: AbortSignal.timeout(SCENARIO_TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          cookie: client.cookie,
          'x-forwarded-for': client.ip,
        },
        body: JSON.stringify({ title: `load-${n}`, body: 'x'.repeat(64), status: 'Active' }),
      })
      return response.ok
    },
  },
]

/**
 * Drive one scenario with `clients` concurrent loops for `durationMs`.
 *
 * Closed-loop (each virtual client issues its next request only once the
 * previous one returns) rather than open-loop at a fixed arrival rate. Closed
 * loop is the honest model for a self-hosted admin console — real clients wait
 * for their response — and it cannot produce the coordinated-omission artefact
 * where a stalled server looks fast because the load generator stopped asking.
 *
 * The width is the `clients` argument and nothing else: this is a bounded
 * fan-out by construction, which is the same property
 * `sovrium/no-unbounded-promise-fanout` exists to require of production code.
 */
const runScenario = async (
  scenario: Scenario,
  baseUrl: string,
  loadClients: readonly LoadClient[],
  dialect: Dialect,
  durationMs: number
): Promise<ScenarioResult> => {
  // Warm-up, discarded. The first requests of a scenario pay for JIT, the
  // connection pool filling, and any lazily-built prepared statement — all
  // real costs, none of them a property of steady-state concurrency, and all
  // of them landing squarely in a p99 computed over a few hundred samples.
  await Promise.all(
    loadClients.map((c, i) => scenario.request(baseUrl, c, -1 - i).catch(() => false))
  )

  const samples: Sample[] = []
  const deadline = Date.now() + durationMs
  const startedAt = Date.now()

  const drive = async (client: LoadClient, clientIndex: number): Promise<void> => {
    let n = 0
    while (Date.now() < deadline) {
      const slotStart = Date.now()
      const t0 = performance.now()
      let ok: boolean
      try {
        ok = await scenario.request(baseUrl, client, clientIndex * 1_000_000 + n)
      } catch {
        ok = false
      }
      samples.push({ ms: performance.now() - t0, ok })
      n += 1
      // Pace this client inside its own rate-limit bucket. Without it a closed
      // loop issues ~275 req/s per client against a 100-per-window cap and
      // spends ~64% of the run collecting 429s — a throttled run that reports
      // a flattering latency because a refusal is fast. Concurrency comes from
      // the NUMBER of clients here, not from any one of them going faster.
      const elapsed = Date.now() - slotStart
      if (elapsed < CLIENT_SLOT_MS) await Bun.sleep(CLIENT_SLOT_MS - elapsed)
    }
  }

  await Promise.all(loadClients.map((c, i) => drive(c, i)))
  return summarizeScenario(
    scenario.name,
    dialect,
    loadClients.length,
    Date.now() - startedAt,
    samples
  )
}

/** Measure every scenario against one booted dialect, then shut it down. */
const measureDialect = async (
  dialect: Dialect,
  databaseUrl: string | null,
  clients: number,
  durationMs: number
): Promise<readonly ScenarioResult[]> => {
  console.log(`\n=== ${dialect} ===`)
  const server = await bootServer(dialect, databaseUrl)
  try {
    const loadClients = await provisionClients(server.url, clients)
    const results: ScenarioResult[] = []
    for (const scenario of SCENARIOS) {
      const result = await runScenario(scenario, server.url, loadClients, dialect, durationMs)
      console.log(
        `  ${result.scenario.padEnd(22)} p50 ${result.p50.toFixed(1).padStart(7)} ms  ` +
          `p99 ${result.p99.toFixed(1).padStart(7)} ms  ` +
          `${result.throughputRps.toFixed(1).padStart(7)} req/s  ` +
          `errors ${result.errors}/${result.requests}`
      )
      results.push(result)
    }
    return results
  } finally {
    server.cleanup()
  }
}

/**
 * Resolve the Postgres URL.
 *
 * `TEST_DATABASE_CONTAINER_URL` is the name the E2E harness already uses for
 * exactly this, so the workflow can hand over the container the shared-setup
 * script started.
 *
 * A MISSING URL IS A HARD FAILURE, never a skip. A dialect arm that quietly
 * disappears is how `migrate-upgrade-path` spent months reporting `5 pass /
 * 0 fail` having never once run Postgres. If this tier cannot measure both
 * dialects it has not measured the thing it exists for, and it says so with a
 * non-zero exit.
 */
const resolvePostgresUrl = (): string => {
  const url = process.env['TEST_DATABASE_CONTAINER_URL'] ?? process.env['LOAD_DATABASE_URL']
  if (!url) {
    throw new Error(
      'Postgres arm requested but neither TEST_DATABASE_CONTAINER_URL nor LOAD_DATABASE_URL is set.\n' +
        'Start one with `bun run specs/ci/setup-shared-containers.ts` and export the printed\n' +
        '`database_url=`, or pass `--dialects sqlite` to measure the default dialect alone.\n' +
        'This is deliberately an error and not a skip: a silently-absent dialect arm is how a\n' +
        'suite reports green having measured half of what it claims.'
    )
  }
  return url
}

const main = async (): Promise<void> => {
  const args = parseArgs(process.argv.slice(2))
  const clients = Number(args['--clients'] ?? DEFAULT_CLIENTS)
  const durationMs = Number(args['--duration-ms'] ?? DEFAULT_DURATION_MS)
  const dialects = (args['--dialects'] ?? 'sqlite,postgres')
    .split(',')
    .map((d) => d.trim()) as readonly Dialect[]

  if (!Number.isFinite(clients) || clients < 1) throw new Error(`--clients must be >= 1`)
  if (!Number.isFinite(durationMs) || durationMs < 1) throw new Error(`--duration-ms must be >= 1`)

  const startedAt = new Date().toISOString()
  console.log(
    `Load tier — ${clients} clients, ${durationMs} ms per scenario, dialects: ${dialects.join(', ')}`
  )

  const results: ScenarioResult[] = []
  for (const dialect of dialects) {
    if (dialect !== 'sqlite' && dialect !== 'postgres') {
      throw new Error(`Unknown dialect '${dialect}'. Known: sqlite, postgres`)
    }
    const url = dialect === 'postgres' ? resolvePostgresUrl() : null
    results.push(...(await measureDialect(dialect, url, clients, durationMs)))
  }

  const markdown = renderMarkdownReport(results, BASELINE_SCENARIO, {
    clients,
    durationMs,
    startedAt,
  })

  const jsonOut = args['--json-out']
  if (jsonOut) {
    writeFileSync(
      jsonOut,
      `${JSON.stringify({ startedAt, clients, durationMs, dialects, results }, null, 2)}\n`
    )
    console.log(`\nJSON written to ${jsonOut}`)
  }
  const summaryOut = args['--summary-out']
  if (summaryOut) {
    writeFileSync(summaryOut, markdown)
    console.log(`Summary written to ${summaryOut}`)
  }
  console.log(`\n${markdown}`)

  // The canary. Written AFTER the report so a broken run still leaves the
  // evidence of how it broke, then fails.
  const broken = results.filter((r) => r.requests === 0 || r.errors / r.requests > MAX_ERROR_RATE)
  if (broken.length > 0) {
    const detail = broken
      .map(
        (r) =>
          `  ${r.dialect}/${r.scenario}: ${r.errors}/${r.requests} failed ` +
          `(${((r.errors / Math.max(r.requests, 1)) * 100).toFixed(1)}%)`
      )
      .join('\n')
    throw new Error(
      `error rate above ${(MAX_ERROR_RATE * 100).toFixed(0)}% — these numbers are NOT a measurement:\n` +
        `${detail}\n\n` +
        'A refusal is fast, so a throttled or unauthenticated run reports HIGHER throughput and\n' +
        'LOWER latency than a working one. Likely causes, in the order they have actually\n' +
        'occurred: the per-IP rate limiter (429 — check TRUSTED_PROXY_HOPS reaches the server\n' +
        'and that CLIENT_SLOT_MS still sits under the 100-per-window cap), an IP-bound session\n' +
        "rejected because a client's apparent IP moved (401), or the app failing outright (5xx)."
    )
  }
}

main().catch((error: unknown) => {
  printStderr(`\nLoad tier FAILED to measure: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
})
