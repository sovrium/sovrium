/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The compressed soak: a server on PostgreSQL under a steady load (ten
 * every-minute crons, two webhooks hit once a minute, OTLP logs on `/v1/logs`),
 * run for minutes with time compressed through the cron's seconds field, while
 * `/api/metrics` is scraped. Midway the server's main thread is held still
 * (SIGSTOP, then SIGCONT, as OBS-METRIC-SCRAPE-010 does) and it must recover.
 *
 * It is a long, deliberate run: never part of `bun run quality` nor of the
 * E2E suite. It holds the machine-wide heavy-gate lock, because its CPU and
 * delay figures are worthless beside another heavy run.
 *
 * What it gates and what it only reports: `soak-metrics.ts`. The app it runs:
 * `soak-app.ts`.
 *
 * USAGE
 *   docker run -d --name sovrium-pg-soak -e POSTGRES_USER=soak -e POSTGRES_PASSWORD=soak \
 *     -e POSTGRES_DB=soak -p 127.0.0.1:55437:5432 pgvector/pgvector:pg16
 *   bun run soak:check --database-url postgres://soak:soak@127.0.0.1:55437/soak --wait
 *     [--minutes 18] [--warmup-minutes 3] [--compression 20] [--crons 10]
 *     [--otlp-every-ms 1000] [--otlp-lines 5] [--stall-ms 600 | --no-stall]
 *     [--sample-every-ms 5000] [--window-seconds 60] [--out <dir>] [--keep-database]
 *     [--label <text>]
 *
 * `--database-url` names an administrative database: the soak creates a fresh
 * one beside it and drops it at the end (`--keep-database` keeps it). The
 * report and every reading are written under `--out`.
 *
 * Exit 0 when every gate passes, 1 when one fails, 2 when the harness itself
 * could not measure (no PostgreSQL, a server without the runtime figures).
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { SQL } from 'bun'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scope from 'effect/Scope'
import { FINAL_FAILURE_RUN_STATUSES } from '@/domain/models/app/automations/automation-run-outcome-service'
import { UNFINISHED_RUN_STATUSES } from '@/domain/models/app/automations/trigger/trigger-history-service'
import { printJournalError } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, start } from '../../lib/effect/command-service'
import { holdMachineLock, type MachineLockLabels } from '../../lib/quality-lock'
import { bannerUrlFrom, waitForReady } from '../../lib/server-boot'
import {
  SOAK_INGEST_KEY,
  SOAK_OTLP_RECEIVER,
  SOAK_WEBHOOKS,
  otlpBatch,
  soakApp,
  soakCronName,
} from './soak-app'
import {
  DEFAULT_HEAP_ALLOWANCE,
  judge,
  parseExposition,
  readingOf,
  type Reading,
  type SoakEvidence,
} from './soak-metrics'
import { renderReport, type DriverTally, type StallObservation } from './soak-report'

const REPO_ROOT = resolve(import.meta.dir, '../../..')
const METRICS_TOKEN = 'soak-check-scrape-token-0123456789abcdef'
const BOOT_TIMEOUT_MS = 120_000
const REQUEST_TIMEOUT_MS = 30_000

/**
 * The most runs one automation may hold unfinished: the 100 a webhook or an
 * ingest may leave waiting (`MAX_WAITING_RUNS`, webhook-admission.ts) plus
 * the 5 running at once by default (`DEFAULT_CONCURRENCY_LIMIT`,
 * concurrency-limit.ts). Both pinned by `soak-metrics.test.ts`.
 */
export const UNFINISHED_CEILING = 100 + 5

/** A driver or cron must reach this share of the runs or answers its cadence promises. */
const LOAD_FLOOR_SHARE = 0.8

/** The longest delay counts as recovered once back under this many seconds. */
const RECOVERED_BELOW_SECONDS = 0.1

/**
 * How long after the stall readings are left out of the trends: the delay's
 * longest figure is the worst of the last minute, so the stall shows in it for
 * about 60 s.
 */
const STALL_SHADOW_MS = 75_000

const SOAK_LOCK_LABELS: MachineLockLabels = {
  tag: 'soak',
  command: 'bun run soak:check',
  heldBy: 'Another heavy run holds the machine-wide lock',
  waitingFor: 'the machine-wide lock',
  staleLabel: 'machine-wide lock',
  runNoun: 'a heavy run',
}

/** The parsed command line. */
export interface SoakOptions {
  readonly databaseUrl: string
  readonly minutes: number
  readonly warmupMinutes: number
  readonly compression: number
  readonly crons: number
  readonly otlpEveryMs: number
  readonly otlpLines: number
  readonly stallMs: number | undefined
  readonly sampleEveryMs: number
  readonly windowSeconds: number
  readonly out: string
  readonly keepDatabase: boolean
  readonly wait: boolean
  readonly label: string
}

/** The command line as options, or the reason it is refused. */
export const parseSoakArgs = (
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>
): SoakOptions | { readonly error: string } => {
  const value = (flag: string): string | undefined => {
    const at = argv.indexOf(flag)
    return at === -1 ? undefined : argv[at + 1]
  }
  const number = (flag: string, fallback: number): number => {
    const raw = value(flag)
    return raw === undefined ? fallback : Number(raw)
  }
  const databaseUrl = value('--database-url') ?? env['SOAK_DATABASE_URL']
  if (databaseUrl === undefined || !/^postgres(ql)?:\/\//i.test(databaseUrl)) {
    return { error: 'a PostgreSQL --database-url (or SOAK_DATABASE_URL) is required' }
  }
  const compression = number('--compression', 20)
  if (!Number.isInteger(60 / compression) || 60 / compression < 1) {
    return { error: '--compression must divide 60 (a cron runs every 60/compression seconds)' }
  }
  const options: SoakOptions = {
    databaseUrl,
    minutes: number('--minutes', 18),
    warmupMinutes: number('--warmup-minutes', 3),
    compression,
    crons: number('--crons', 10),
    otlpEveryMs: number('--otlp-every-ms', 1000),
    otlpLines: number('--otlp-lines', 5),
    stallMs: argv.includes('--no-stall') ? undefined : number('--stall-ms', 600),
    sampleEveryMs: number('--sample-every-ms', 5000),
    windowSeconds: number('--window-seconds', 60),
    out: value('--out') ?? join(tmpdir(), `sovrium-soak-${String(Date.now())}`),
    keepDatabase: argv.includes('--keep-database'),
    wait: argv.includes('--wait'),
    label: value('--label') ?? 'PostgreSQL',
  }
  const numbers = [
    options.minutes,
    options.warmupMinutes,
    options.crons,
    options.otlpEveryMs,
    options.otlpLines,
    options.sampleEveryMs,
    options.windowSeconds,
  ]
  if (numbers.some((n) => !Number.isFinite(n) || n <= 0)) {
    return { error: 'every numeric option must be a positive number' }
  }
  if (options.warmupMinutes >= options.minutes) {
    return { error: '--warmup-minutes must be shorter than --minutes' }
  }
  return options
}

/** The URL of a fresh database beside the administrative one. */
const siblingUrl = (adminUrl: string, database: string): string => {
  const url = new URL(adminUrl)
  url.pathname = `/${database}`
  return url.toString()
}

/** A server the soak booted: where it answers, its pid, and how it stops. */
interface SoakServer {
  readonly url: string
  readonly pid: number
  readonly refusedWrites: () => number
  readonly stop: () => Promise<void>
}

/**
 * Boot the CLI against `databaseUrl` with the soak's app, reading both output
 * streams for the whole run: into `server.log`, counting the write gate's
 * refusals, and never letting a pipe fill (a server nobody reads wedges).
 */
const bootServer = async (databaseUrl: string, options: SoakOptions): Promise<SoakServer> => {
  const lockDir = mkdtempSync(join(tmpdir(), 'sovrium-soak-lock-'))
  const dataDir = mkdtempSync(join(tmpdir(), 'sovrium-soak-data-'))
  const logPath = join(options.out, 'server.log')
  const scope = await Effect.runPromise(Scope.make())
  const app = soakApp({ cronCount: options.crons, everySeconds: 60 / options.compression })
  const child = await Effect.runPromise(
    start(['bun', 'run', 'src/cli/index.ts'], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        APP_SCHEMA: JSON.stringify(app),
        PORT: '0',
        SOVRIUM_BIND_HOST: '127.0.0.1',
        BASE_URL: 'http://127.0.0.1',
        SOVRIUM_LOCK_DIR: lockDir,
        SOVRIUM_DATA_DIR: dataDir,
        AUTH_SECRET: 'soak-check-secret-at-least-32-characters-long',
        DATABASE_URL: databaseUrl,
        SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
      },
      inherit: false,
    }).pipe(Effect.provideService(Scope.Scope, scope), Effect.provide(CommandServiceLive))
  )
  const state = { buffer: '', refused: 0, url: undefined as string | undefined }
  const pump = async (stream: unknown): Promise<void> => {
    if (!(stream instanceof ReadableStream)) return
    const decoder = new TextDecoder()
    const reader = (stream as ReadableStream<Uint8Array>).getReader()
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        const text = decoder.decode(value, { stream: true })
        appendFileSync(logPath, text)
        state.buffer += text
        state.url ??= bannerUrlFrom(state.buffer)
        const lines = state.buffer.split('\n')
        state.buffer = lines.pop() ?? ''
        state.refused += lines.filter((line) =>
          line.includes('[server-presence] a write was refused')
        ).length
      }
    } catch {
      // The process was killed mid-read: nothing more to read.
    } finally {
      reader.releaseLock()
    }
  }
  void pump(child.stdout)
  void pump(child.stderr)
  const stop = async (): Promise<void> => {
    await Effect.runPromise(Scope.close(scope, Exit.succeed(undefined)))
    rmSync(lockDir, { recursive: true, force: true })
    rmSync(dataDir, { recursive: true, force: true })
  }
  const deadline = Date.now() + BOOT_TIMEOUT_MS
  while (state.url === undefined) {
    if (Date.now() > deadline) {
      await stop()
      throw new Error(
        `the server printed no listen banner in ${String(BOOT_TIMEOUT_MS / 1000)} s; see ${logPath}`
      )
    }
    await Bun.sleep(100)
  }
  await waitForReady(state.url, 'soak', BOOT_TIMEOUT_MS)
  const lock = JSON.parse(readFileSync(join(lockDir, 'lock'), 'utf8')) as { readonly pid: number }
  return { url: state.url, pid: lock.pid, refusedWrites: () => state.refused, stop }
}

/** A driver: a request sent every `everyMs` on its own cadence, whatever the last one did. */
const driver = (
  name: string,
  everyMs: number,
  send: (sequence: number) => Promise<Response>
): { readonly tally: () => DriverTally; readonly stop: () => Promise<void> } => {
  const byStatus: Record<string, number> = {}
  const latenciesMs: number[] = []
  const inFlight = new Set<Promise<void>>()
  const counters = { peak: 0, sequence: 0 }
  const fire = (): void => {
    const startedAt = performance.now()
    const sequence = counters.sequence++
    const request: Promise<void> = send(sequence)
      .then(async (response) => {
        await response.arrayBuffer()
        byStatus[String(response.status)] = (byStatus[String(response.status)] ?? 0) + 1
      })
      .catch(() => {
        byStatus['no answer'] = (byStatus['no answer'] ?? 0) + 1
      })
      .finally(() => {
        latenciesMs.push(performance.now() - startedAt)
        inFlight.delete(request)
      })
    inFlight.add(request)
    counters.peak = Math.max(counters.peak, inFlight.size)
  }
  const timer = setInterval(fire, everyMs)
  return {
    tally: () => ({ name, byStatus: { ...byStatus }, latenciesMs, peakInFlight: counters.peak }),
    stop: async () => {
      clearInterval(timer)
      await Promise.all([...inFlight])
    },
  }
}

const postJson = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })

const runCountsByAutomation = async (sql: SQL): Promise<Record<string, Record<string, number>>> => {
  const rows = (await sql`
    SELECT d.name AS name, r.status AS status, count(*)::int AS count
    FROM system.automation_runs r JOIN system.automation_definitions d ON d.id = r.automation_id
    GROUP BY d.name, r.status`) as { name: string; status: string; count: number }[]
  return rows.reduce<Record<string, Record<string, number>>>((byName, row) => {
    byName[row.name] = { ...byName[row.name], [row.status]: row.count }
    return byName
  }, {})
}

const unfinishedOf = (counts: Record<string, Record<string, number>>): Record<string, number> =>
  Object.fromEntries(
    Object.entries(counts).map(([name, statuses]) => [
      name,
      Object.entries(statuses)
        .filter(([status]) => UNFINISHED_RUN_STATUSES.has(status))
        .reduce((sum, [, count]) => sum + count, 0),
    ])
  )

/** Scrape `/api/metrics` and count the unfinished runs: one reading. */
const sample = async (
  server: SoakServer,
  sql: SQL,
  atMs: number
): Promise<Reading | { readonly missing: readonly string[] }> => {
  const response = await fetch(`${server.url}/api/metrics`, {
    headers: { Authorization: `Bearer ${METRICS_TOKEN}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (response.status !== 200)
    return { missing: [`/api/metrics answered ${String(response.status)}`] }
  const samples = parseExposition(await response.text())
  return readingOf(samples, atMs, unfinishedOf(await runCountsByAutomation(sql)))
}

/** Hold the main thread still for `heldMs`, then send a webhook that must write. */
const injectStall = async (server: SoakServer, heldMs: number) => {
  process.kill(server.pid, 'SIGSTOP')
  try {
    await Bun.sleep(heldMs)
  } finally {
    process.kill(server.pid, 'SIGCONT')
  }
  const startedAt = performance.now()
  try {
    const response = await postJson(`${server.url}/api/automations/${SOAK_WEBHOOKS[0]}/webhook`, {
      probe: 'after-stall',
    })
    const body = (await response.json().catch(() => ({}))) as { readonly status?: string }
    return {
      status: response.status,
      ms: Math.round(performance.now() - startedAt),
      wrote: response.status === 200 && body.status === 'completed',
    }
  } catch {
    return { status: undefined, ms: undefined, wrote: false }
  }
}

const log = (line: string): void => console.log(`[soak] ${line}`)

/** One soak against one fresh database. */
const soak = async (options: SoakOptions): Promise<number> => {
  mkdirSync(options.out, { recursive: true })
  const database = `soak_${String(Date.now())}`
  const admin = new SQL(options.databaseUrl)
  await admin.unsafe(`CREATE DATABASE ${database}`)
  const databaseUrl = siblingUrl(options.databaseUrl, database)
  const sql = new SQL(databaseUrl)
  log(`database ${database}, report under ${options.out}`)
  const server = await bootServer(databaseUrl, options).catch(async (error: unknown) => {
    await sql.close()
    await admin.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`)
    await admin.close()
    throw error
  })
  log(`server ${server.url}, pid ${String(server.pid)}`)
  try {
    await sql`INSERT INTO apps (name, ingest_key) VALUES ('billing', ${SOAK_INGEST_KEY})`
    const everyMs = (60 / options.compression) * 1000
    const startedAt = Date.now()
    const drivers = [
      ...SOAK_WEBHOOKS.map((name) =>
        driver(name, everyMs, (n) =>
          postJson(`${server.url}/api/automations/${name}/webhook`, { order: n, total: 42.5 })
        )
      ),
      driver(SOAK_OTLP_RECEIVER, options.otlpEveryMs, (n) =>
        postJson(`${server.url}/v1/logs`, otlpBatch(options.otlpLines, Date.now(), n), {
          Authorization: `Bearer ${SOAK_INGEST_KEY}`,
        })
      ),
    ]
    const totalMs = options.minutes * 60_000
    const warmupMs = options.warmupMinutes * 60_000
    const stallAtMs = warmupMs + (totalMs - warmupMs) / 2
    const readings: Reading[] = []
    const stallState: { probe?: Awaited<ReturnType<typeof injectStall>>; atMs?: number } = {}
    const readingsPath = join(options.out, 'readings.jsonl')
    while (Date.now() - startedAt < totalMs) {
      const atMs = Date.now() - startedAt
      if (options.stallMs !== undefined && stallState.atMs === undefined && atMs >= stallAtMs) {
        stallState.atMs = atMs
        log(`holding the main thread ${String(options.stallMs)} ms`)
        stallState.probe = await injectStall(server, options.stallMs)
        log(
          `probe after the stall: ${String(stallState.probe.status)} in ${String(stallState.probe.ms)} ms`
        )
      }
      const reading = await sample(server, sql, Date.now() - startedAt)
      if ('missing' in reading) {
        log(`the scrape lacks ${reading.missing.join(', ')}: this server cannot be soaked`)
        return 2
      }
      readings.push(reading)
      appendFileSync(readingsPath, `${JSON.stringify(reading)}\n`)
      if (readings.length % 12 === 1) {
        log(
          `${(reading.atMs / 60_000).toFixed(1)} min: heap ${(reading.heapBytes / 1_048_576).toFixed(1)} MiB, ` +
            `rss ${(reading.rssBytes / 1_048_576).toFixed(1)} MiB, delay p99 ${(reading.delay.p99 * 1000).toFixed(1)} ms, ` +
            `max ${(reading.delay.max * 1000).toFixed(1)} ms, unfinished ${String(Math.max(0, ...Object.values(reading.unfinished)))}`
        )
      }
      await Bun.sleep(Math.max(0, options.sampleEveryMs - (Date.now() - startedAt - atMs)))
    }
    await Promise.all(drivers.map((d) => d.stop()))
    const tallies = drivers.map((d) => d.tally())
    const counts = await runCountsByAutomation(sql)
    const windowMs = options.windowSeconds * 1000
    const stall =
      stallState.atMs === undefined
        ? undefined
        : {
            fromMs: stallState.atMs,
            toMs: stallState.atMs + Math.max(2 * windowMs, STALL_SHADOW_MS),
          }
    const afterStall =
      stallState.atMs === undefined ? [] : readings.filter((r) => r.atMs > (stallState.atMs ?? 0))
    const recovered = afterStall.find((r, i) => i > 0 && r.delay.max < RECOVERED_BELOW_SECONDS)
    const stallObservation: StallObservation | undefined =
      stallState.atMs === undefined || options.stallMs === undefined
        ? undefined
        : {
            atMs: stallState.atMs,
            heldMs: options.stallMs,
            maxDelayAfter:
              afterStall.length === 0 ? undefined : Math.max(...afterStall.map((r) => r.delay.max)),
            recoveredAfterMs:
              recovered === undefined ? undefined : recovered.atMs - stallState.atMs,
            recoveredBelow: RECOVERED_BELOW_SECONDS,
            probeStatus: stallState.probe?.status,
            probeMs: stallState.probe?.ms,
          }
    const cronRuns = (totalMs / 1000) * (options.compression / 60)
    const evidence: SoakEvidence = {
      readings,
      warmupMs,
      windowMs,
      stall,
      allowance: DEFAULT_HEAP_ALLOWANCE,
      unfinishedCeiling: UNFINISHED_CEILING,
      refusedWrites: server.refusedWrites(),
      failedRuns: Object.values(counts)
        .flatMap((statuses) => Object.entries(statuses))
        .filter(([status]) => FINAL_FAILURE_RUN_STATUSES.includes(status))
        .reduce((sum, [, count]) => sum + count, 0),
      serverErrors: tallies
        .flatMap((t) => Object.entries(t.byStatus))
        .filter(([status]) => Number(status) >= 500 && status !== '503')
        .reduce((sum, [, count]) => sum + count, 0),
      cronCompleted: Object.fromEntries(
        Array.from({ length: options.crons }, (_, i) => soakCronName(i + 1)).map((name) => [
          name,
          (counts[name]?.['completed'] ?? 0) + (counts[name]?.['success'] ?? 0),
        ])
      ),
      cronFloor: Math.floor(cronRuns * LOAD_FLOOR_SHARE),
      driverOk: Object.fromEntries(
        tallies.map((t) => [
          t.name,
          Object.entries(t.byStatus)
            .filter(([status]) => Number(status) < 300)
            .reduce((sum, [, count]) => sum + count, 0),
        ])
      ),
      driverFloor: Math.floor(
        Math.min(totalMs / everyMs, totalMs / options.otlpEveryMs) * LOAD_FLOOR_SHARE
      ),
      writeAfterStall: stallState.probe?.wrote,
    }
    const gates = judge(evidence)
    const report = renderReport(
      {
        label: options.label,
        minutes: options.minutes,
        compression: options.compression,
        cronCount: options.crons,
        everySeconds: 60 / options.compression,
        otlpEveryMs: options.otlpEveryMs,
        drivers: tallies,
        runsByStatus: counts,
        stall: stallObservation,
        unfinishedAtEnd: unfinishedOf(counts),
      },
      evidence,
      gates
    )
    writeFileSync(join(options.out, 'report.md'), report)
    console.log(`\n${report}`)
    log(`report: ${join(options.out, 'report.md')}`)
    return gates.every((gate) => gate.passed) ? 0 : 1
  } finally {
    process.kill(server.pid, 'SIGCONT')
    await server.stop()
    await sql.close()
    if (!options.keepDatabase) {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`)
    }
    await admin.close()
  }
}

if (import.meta.main) {
  const options = parseSoakArgs(process.argv.slice(2), process.env)
  if ('error' in options) {
    printJournalError('soak', options.error)
    process.exit(2)
  }
  const release = await holdMachineLock({
    wait: options.wait,
    cwd: REPO_ROOT,
    labels: SOAK_LOCK_LABELS,
  })
  const code = await soak(options).catch((error: unknown) => {
    printJournalError(
      'soak',
      `the soak could not run: ${error instanceof Error ? error.message : String(error)}`
    )
    return 2
  })
  release()
  process.exit(code)
}
