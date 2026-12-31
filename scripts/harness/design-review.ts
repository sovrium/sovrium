/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * On-demand design-system review tool.
 *
 * Boots Sovrium serving the design-system reference apps, then runs Impeccable's
 * URL-mode scanner (`impeccable detect <url> --json`) against the rendered pages
 * and reports UI design anti-patterns (line-length, nested-cards, skipped-heading,
 * low-contrast, gradient-text, etc.).
 *
 * WHY URL mode (not regex/file mode): Impeccable's `--fast` regex/file mode scans
 * the TypeScript source — including code comments and `.test.ts` files — and cannot
 * resolve Tailwind utilities, so it produces only false positives here. URL mode
 * renders the actual pages in a real browser and inspects computed styles, which is
 * accurate and low-noise. This tool therefore uses URL mode exclusively.
 *
 * WHY this is NOT in `bun run quality`: this is a deliberately on-demand review
 * command, not a CI gate. It defaults to advisory (exit 0); pass `--strict` to make
 * it exit non-zero when non-benign findings exist.
 *
 * Browser reuse: Impeccable 4's native URL scanner (`@impeccable/cli-<platform>`)
 * drives an installed Chromium-based browser and honours `IMPECCABLE_BROWSER` (and,
 * for compatibility, `PUPPETEER_EXECUTABLE_PATH`). We point both at Playwright's
 * already-installed Chromium, so no second browser is needed and the scan never
 * depends on a system Chrome.
 *
 * Two target modes, mutually exclusive:
 *
 *   FIXTURE mode (default) — boots the reference apps itself and scans their routes.
 *   URL mode (`--url`)     — scans an ALREADY-RUNNING server and boots NOTHING, so it
 *                            reaches a real app the fixture union can never name:
 *                            the operator console (`bun run app:admin`), a template
 *                            (`bun run app:template <slug>`), or a business app booted
 *                            from its own repository. `--url` is repeatable (once per page); it is
 *                            deliberately NOT comma-separated, because a comma is a
 *                            legal URL character and splitting on it would corrupt a
 *                            query string.
 *
 * The same detector set and the same `BENIGN_ANTIPATTERNS` allow-list apply in both
 * modes — a finding does not become benign because it was found on a live app.
 *
 * Which DESIGN.md judges a page: a `--url` scan names its app with `--app`, whose
 * own records are rendered for the scan (`design-review-records.ts`); without
 * `--app` it runs with `--no-design-system`, and says so.
 *
 * Every `--url` scan goes through a local proxy that answers the dev live-reload
 * routes with 204 (`design-review-proxy.ts`), and every run is classified before
 * its findings are believed (`design-review-outcome.ts`): a page the scanner never
 * looked at prints `SCAN INVALID — …` and fails the review, never "0 findings".
 *
 * ## Effect usage
 *
 * Argument parsing and reporting stay plain synchronous TypeScript: neither spawns a
 * process, touches the network, nor holds a scoped resource. Everything that DOES —
 * the two child processes this tool runs (`bun -e` to serialize a reference-app
 * schema, `node <impeccable>` to scan a URL) and the booted fixture server — goes
 * through Effect. The two child processes run through `CommandService`: both are
 * bounded, run-to-completion commands, which is exactly the shape
 * `CommandService.spawn` acquires and releases (a timed-out child is reaped, and
 * stdout and stderr are drained concurrently). The booted fixture server cannot go
 * through `CommandService` the same way — it never exits, so nothing could ever await
 * its `proc.exited` — but it is exactly the "booted server" example
 * `effect-conventions.md` names for a scoped resource: it is acquired with
 * `Effect.acquireRelease` so an interrupt, a timeout, and an ordinary scan failure
 * all run the same shutdown, the same way the internal child inside `CommandService`
 * itself is acquired. Every `fetch` call carries an `AbortSignal.timeout`.
 *
 * Usage:
 *   bun run design:review                                # scan all fixture pages (default)
 *   bun run design:review --page foundations             # scan /foundations only
 *   bun run design:review --page ui-kit                  # scan /ui-kit only
 *   bun run design:review --url http://localhost:5002/   # scan one page of a live app
 *   bun run design:review --url <a> --url <b>            # scan several live pages
 *   bun run design:review --url <a> --cookie 'k=v'       # scan a gated page as a signed-in user
 *   bun run design:review --url <a> --app <config|dir>   # judge it against that app's DESIGN.md
 *   bun run design:review --json                         # machine-readable output
 *   bun run design:review --strict                       # exit non-zero on non-benign findings
 *
 * @see docs/infrastructure/quality/design-system-review.md
 * @see specs/design-system/fixtures/reference-app.ts
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import * as Data from 'effect/Data'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Schedule from 'effect/Schedule'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn as runCommand, start } from '../lib/effect/command-service'
import {
  classifyScannerRun,
  formatInvalidLine,
  formatPageTally,
  printHumanReport,
  reviewExitCode,
  scannerTimedOut,
  toPageResult,
  withDocumentStatus,
  type PageResult,
} from './design-review-outcome'
import { acquireScanProxy, proxiedScanUrl } from './design-review-proxy'
import {
  acquireDesignRecords,
  detectInvocation,
  NO_DESIGN_SYSTEM_NOTICE,
  type DetectInvocation,
} from './design-review-records'
import type { Subprocess } from 'bun'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Page descriptor: which reference-app export serves which route. */
interface PageTarget {
  /** CLI selector (`--page <id>`). */
  readonly id: 'foundations' | 'ui-kit'
  /** Named export in specs/design-system/fixtures/reference-app.ts. */
  readonly exportName: 'designSystemReferenceApp' | 'uiKitReferenceApp'
  /** Route served by that app that we scan. */
  readonly route: string
}

const PAGE_TARGETS: readonly PageTarget[] = [
  { id: 'foundations', exportName: 'designSystemReferenceApp', route: '/foundations' },
  { id: 'ui-kit', exportName: 'uiKitReferenceApp', route: '/ui-kit' },
]

/**
 * One thing to scan. A `fixture` target owns a server boot; a `url` target does not —
 * it points at a server somebody else is already running, which is the whole reason
 * `--url` exists.
 */
type ScanTarget =
  | { readonly kind: 'fixture'; readonly target: PageTarget }
  | { readonly kind: 'url'; readonly url: string }

/**
 * Every failure this tool can produce that is NOT already a typed `CommandError`
 * from `CommandService`. One shape rather than one class per call site: nothing
 * downstream branches on WHICH kind of harness failure occurred — every one of
 * them is printed and turns into exit code 1 — so the only thing worth typing
 * is "this failed for a reason that isn't a command's own exit code".
 */
class HarnessError extends Data.TaggedError('HarnessError')<{
  readonly message: string
  readonly cause?: unknown
}> {}

// ---------------------------------------------------------------------------
// Expected / benign showcase findings (documented suppress-list)
// ---------------------------------------------------------------------------
//
// THE LIST IS EMPTY. `BENIGN_ANTIPATTERNS` below holds nothing, so every finding
// this tool reports counts toward the `--strict` exit code. See
// docs/infrastructure/quality/design-system-review.md for the full rationale.
const BENIGN_ANTIPATTERNS = new Set<string>([])

// ---------------------------------------------------------------------------
// CLI argument parsing
// ---------------------------------------------------------------------------

interface CliOptions {
  readonly page: 'foundations' | 'ui-kit' | 'all'
  /** Explicit `--url` targets. Non-empty means URL mode; empty means fixture mode. */
  readonly urls: readonly string[]
  readonly json: boolean
  readonly strict: boolean
  /** Extra `Cookie` content the `--url` proxy forwards (`design-review-proxy.ts`). */
  readonly cookie?: string
  /** The config or template directory whose DESIGN.md judges the `--url` pages. */
  readonly app?: string
}

function parsePageValue(value: string | undefined): CliOptions['page'] {
  if (value === 'foundations' || value === 'ui-kit' || value === 'all') return value
  throw new Error(`Invalid --page value: ${value ?? '(missing)'} (expected foundations|ui-kit|all)`)
}

/**
 * Validate one `--url` value. The value is returned VERBATIM rather than normalised,
 * so the report labels exactly what was typed; only the parse and the scheme are
 * checked. A non-http(s) URL is rejected here rather than handed to Impeccable, whose
 * failure for a `file:` or `ftp:` target is an opaque puppeteer error.
 */
function parseUrlValue(value: string | undefined): string {
  if (value === undefined || value.length === 0 || value.startsWith('--')) {
    throw new Error(
      'Missing --url value (expected an absolute http(s) URL, e.g. --url http://localhost:5002/)'
    )
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(
      `Invalid --url value: ${value} (expected an absolute http(s) URL, e.g. http://localhost:5002/)`
    )
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid --url value: ${value} (only http:// and https:// URLs can be scanned)`)
  }
  return value
}

function parseAppValue(value: string | undefined): string {
  if (value === undefined || value.length === 0 || value.startsWith('--')) {
    throw new Error('Missing --app value (expected a config file or a template directory)')
  }
  return value
}

function parseCookieValue(value: string | undefined): string {
  if (value === undefined || value.length === 0 || value.startsWith('--')) {
    throw new Error(
      "Missing --cookie value (expected a Cookie header, e.g. --cookie 'session=abc')"
    )
  }
  return value
}

function parseArgs(argv: readonly string[]): CliOptions {
  let page: CliOptions['page'] = 'all'
  let pageGiven = false
  let json = false
  let strict = false
  const urls: string[] = []
  let cookie: string | undefined
  let app: string | undefined

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    switch (true) {
      case arg === '--json': {
        json = true
        break
      }
      case arg === '--strict': {
        strict = true
        break
      }
      case arg === '--page': {
        page = parsePageValue(argv[i + 1])
        pageGiven = true
        i++
        break
      }
      case arg?.startsWith('--page=') ?? false: {
        page = parsePageValue(arg!.slice('--page='.length))
        pageGiven = true
        break
      }
      case arg === '--url': {
        urls.push(parseUrlValue(argv[i + 1]))
        i++
        break
      }
      case arg?.startsWith('--url=') ?? false: {
        urls.push(parseUrlValue(arg!.slice('--url='.length)))
        break
      }
      case arg === '--cookie': {
        cookie = parseCookieValue(argv[i + 1])
        i++
        break
      }
      case arg?.startsWith('--cookie=') ?? false: {
        cookie = parseCookieValue(arg!.slice('--cookie='.length))
        break
      }
      case arg === '--app': {
        app = parseAppValue(argv[i + 1])
        i++
        break
      }
      case arg?.startsWith('--app=') ?? false: {
        app = parseAppValue(arg!.slice('--app='.length))
        break
      }
      default:
        break
    }
  }

  if (app !== undefined && (pageGiven || urls.length === 0)) {
    throw new Error(
      '--app applies to --url scans only, and excludes --page: the fixture pages are drawn on ' +
        "the engine's default, which the repository's own DESIGN.md records."
    )
  }

  if (pageGiven && urls.length > 0) {
    throw new Error(
      '--page and --url are mutually exclusive: --page selects a built-in reference fixture ' +
        '(which this tool boots itself), while --url scans a server you are already running. ' +
        'Pass one or the other.'
    )
  }

  if (cookie !== undefined && urls.length === 0) {
    throw new Error(
      '--cookie applies to --url scans only: the fixture pages this tool boots itself need no session.'
    )
  }

  return {
    page,
    urls,
    json,
    strict,
    ...(cookie === undefined ? {} : { cookie }),
    ...(app === undefined ? {} : { app }),
  }
}

/**
 * Decide what to scan. `--url` targets win outright — `parseArgs` has already refused
 * the combination, so a non-empty `urls` means fixture mode was never requested.
 */
function resolveTargets(options: CliOptions): readonly ScanTarget[] {
  if (options.urls.length > 0) {
    return options.urls.map((url) => ({ kind: 'url', url }) as const)
  }
  return PAGE_TARGETS.filter((t) => options.page === 'all' || t.id === options.page).map(
    (target) => ({ kind: 'fixture', target }) as const
  )
}

// ---------------------------------------------------------------------------
// Playwright Chromium resolution
// ---------------------------------------------------------------------------

/**
 * Resolve the Playwright-managed Chromium executable so Impeccable's scanner reuses
 * it (via IMPECCABLE_BROWSER) instead of looking for a system Chrome.
 *
 * `existsSync` is a filesystem check, not a process or a scope (SC1), so this stays
 * a plain function; only the failure is surfaced as an `Effect.fail` so the caller
 * doesn't need a second error-handling style for the one synchronous check in a file
 * otherwise built from Effect.
 */
function resolveChromiumPath(): Effect.Effect<string, HarnessError> {
  const execPath = chromium.executablePath()
  if (!execPath || !existsSync(execPath)) {
    return Effect.fail(
      new HarnessError({
        message:
          'Playwright Chromium not found. Install the project browsers with:\n' +
          '  bunx playwright install chromium\n' +
          `(resolved path was: ${execPath || '(empty)'})`,
      })
    )
  }
  return Effect.succeed(execPath)
}

// ---------------------------------------------------------------------------
// Server lifecycle
// ---------------------------------------------------------------------------

/**
 * Serialize a reference-app schema to JSON in a short-lived child process, keeping
 * this script from statically importing the heavy `@/presentation` graph that the
 * spec fixture pulls in. The reference apps round-trip cleanly to JSON.
 *
 * Routed through `CommandService` (SC2): this is a bounded, run-to-completion
 * command with no need to see partial output before exit, which is exactly the
 * shape `CommandService.spawn` handles.
 */
// Return type intentionally uninferred here: this is `Effect<string, CommandError,
// CommandService>` (the dependency comes from `runCommand`), and hand-writing that
// R channel is more likely to drift from the real requirement than to document it.
const serializeReferenceApp = (exportName: PageTarget['exportName']) =>
  Effect.gen(function* () {
    const code = `import { ${exportName} } from './specs/design-system/fixtures/reference-app.ts'; process.stdout.write(JSON.stringify(${exportName}))`
    const result = yield* runCommand(['bun', '-e', code], {
      // Serializing a reference-app schema literal to JSON is near-instant work
      // with no I/O beyond stdout; 15s is generous headroom for a cold Bun start
      // on a loaded runner without masking a genuine hang.
      timeout: 15_000,
    })
    return result.stdout
  })

/**
 * The scratch lock dir + SQLite file are a SCOPED resource (SC1) in their own
 * right, independent of the server process: acquired before the server
 * starts (its env points at them) and removed after the server is gone
 * (scope release runs LIFO, so `start()`'s own release reaps the process
 * first). Both live in the same enclosing scope, so an interrupt, a timeout
 * and an ordinary scan failure all tear down the same way.
 */
const acquireScratchFiles = () =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const lockDir = mkdtempSync(join(tmpdir(), 'sovrium-dsr-lock-'))
      const dbPath = join(
        tmpdir(),
        `sovrium-dsr-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
      )
      return { lockDir, dbPath }
    }),
    ({ lockDir, dbPath }) =>
      Effect.sync(() => {
        rmSync(lockDir, { recursive: true, force: true })
        rmSync(dbPath, { force: true })
        rmSync(`${dbPath}-wal`, { force: true })
        rmSync(`${dbPath}-shm`, { force: true })
      })
  )

/**
 * Resolve the chosen port by parsing the server's `http://localhost:<port>`
 * banner out of its stdout/stderr.
 *
 * `CommandService.start` hands back a live Bun `Subprocess`, whose streams
 * are Web `ReadableStream`s (not Node `ChildProcess` EventEmitters), so this
 * pumps both with `getReader().read()` instead of `.on('data', …)`. The
 * matching logic — accumulate into a buffer, split on COMPLETE lines only,
 * search for the pattern — is otherwise unchanged from the EventEmitter
 * version: stdout arrives in arbitrary chunks, so matching the buffer
 * directly (rather than only whole lines) risks resolving a truncated port
 * (`:5631` for `:56312`) at a chunk boundary.
 */
function waitForPort(proc: Subprocess): Promise<number> {
  return new Promise((resolve, reject) => {
    let buffer = ''
    let settled = false

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error(`Server did not start within 30s. Output:\n${buffer.slice(-1000)}`))
    }, 30_000)

    const finish = (run: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      run()
    }

    const checkBuffer = () => {
      const lines = buffer.split('\n').slice(0, -1)
      const match = lines
        .map((line) => line.match(/http:\/\/localhost:(\d+)/))
        .find((m): m is RegExpMatchArray => m !== null)
      const portText = match?.[1]
      if (portText !== undefined) finish(() => resolve(parseInt(portText, 10)))
    }

    const pump = async (stream: unknown): Promise<void> => {
      if (!(stream instanceof ReadableStream)) return
      const decoder = new TextDecoder()
      const reader = (stream as ReadableStream<Uint8Array>).getReader()
      try {
        while (!settled) {
          const { value, done } = await reader.read()
          if (done) return
          buffer += decoder.decode(value, { stream: true })
          checkBuffer()
        }
      } catch {
        // The stream errored (e.g. the process was killed mid-read) — nothing
        // more to read from it; the exit/timeout races below still apply.
      } finally {
        reader.releaseLock()
      }
    }

    void pump(proc.stdout)
    void pump(proc.stderr)
    proc.exited.then((code) => {
      finish(() =>
        reject(
          new Error(`Server exited before starting (code ${code}). Output:\n${buffer.slice(-1000)}`)
        )
      )
    })
  })
}

/**
 * Boot Sovrium and wait for its listen banner, as a scoped resource.
 *
 * `start` is `CommandService`'s primitive for a LONG-LIVED child: unlike
 * `spawn`, it does not wait on `exited` — which for a server that is not
 * supposed to exit would mean waiting for the timeout, every time — and it
 * hands back the live `Subprocess` bound to the enclosing scope, so an
 * interrupt, a timeout and an ordinary scan failure all reap it via the same
 * SIGTERM-then-SIGKILL release `CommandService`'s other children get. Splitting
 * acquisition (`start`) from the readiness wait (`waitForPort`) matters:
 * `start` succeeds as soon as the process exists, before anything checks
 * whether it ever answers, so a readiness failure still closes the scope — and
 * still reaps the process — because a SCOPE is doing the work here, not a
 * hand-rolled `try/finally` that a new failure path could bypass.
 * `inherit: false` is required here (`start`'s own default is `true`, for the
 * ordinary case of a server whose log IS the point) because this caller reads
 * the banner out of the piped streams instead of letting them reach the
 * terminal.
 */
const bootServer = (appSchemaJson: string) =>
  Effect.gen(function* () {
    const { lockDir, dbPath } = yield* acquireScratchFiles()
    const serverProcess = yield* start(['bun', 'run', 'src/cli/index.ts'], {
      env: {
        ...process.env,
        NODE_ENV: 'development', // Avoid production CSS check
        APP_SCHEMA: appSchemaJson,
        PORT: '0', // Bun auto-selects an available port
        SOVRIUM_LOCK_DIR: lockDir, // Isolate instance lock per boot
        DATABASE_URL: `file:${dbPath}`, // SQLite zero-config default
        AUTH_SECRET: 'design-review-secret-32chars-minimum', // >=32 chars required
      },
      inherit: false,
    })
    const port = yield* Effect.tryPromise({
      try: () => waitForPort(serverProcess),
      catch: (cause) =>
        new HarnessError({
          message: cause instanceof Error ? cause.message : String(cause),
          cause,
        }),
    })
    return { process: serverProcess, port }
  })

/**
 * Per-attempt deadline for the readiness poll (SC3).
 *
 * 2 s is far longer than a local render and far shorter than the overall poll
 * budget below: each attempt bounds ONE connect attempt, so a single hung
 * connect cannot consume the whole poll and make a fine server read as "did not
 * become ready".
 */
const ROUTE_POLL_TIMEOUT_MS = 2000
/** Gap between readiness attempts. */
const ROUTE_POLL_INTERVAL_MS = 250
/**
 * The readiness poll is bounded BOTH by attempt count and by wall clock
 * (`Schedule.upTo` stops on whichever limit is hit first), rather than by
 * attempt count alone: 60 attempts at a 250ms interval is already 15s of
 * sleeping before any connect time is added, and an unbounded-by-wall-clock
 * loop that happens to keep getting fast-failing connects could run far longer
 * than any caller expects. 30s matches the order of magnitude of
 * `waitForPort`'s own 30s boot budget above, so a server that is fine takes
 * one poll cycle and a server that is truly stuck fails within a comparable
 * window to the boot step that preceded it.
 */
const ROUTE_POLL_MAX_ATTEMPTS = 60
const ROUTE_POLL_OVERALL_TIMEOUT_MS = 30_000

/** One readiness probe: the route must answer, and must answer 200. */
const pollRouteOnce = (baseUrl: string, route: string): Effect.Effect<void, HarnessError> =>
  Effect.tryPromise({
    try: () => fetch(`${baseUrl}${route}`, { signal: AbortSignal.timeout(ROUTE_POLL_TIMEOUT_MS) }),
    catch: (cause) => new HarnessError({ message: `${baseUrl}${route} not yet reachable`, cause }),
  }).pipe(
    Effect.flatMap((response) =>
      response.ok
        ? Effect.void
        : Effect.fail(
            new HarnessError({ message: `${baseUrl}${route} answered HTTP ${response.status}` })
          )
    )
  )

/**
 * Poll a route until it returns HTTP 200 (server fully ready).
 *
 * Bounded by both attempt count AND wall clock (see the constants above) —
 * never an unbounded loop. `Effect.retry` propagates the LAST failure once the
 * schedule stops recurring, which is what turns into the final "did not become
 * ready" report.
 */
const waitForRoute = (baseUrl: string, route: string): Effect.Effect<void, HarnessError> =>
  pollRouteOnce(baseUrl, route).pipe(
    Effect.retry(
      Schedule.spaced(Duration.millis(ROUTE_POLL_INTERVAL_MS)).pipe(
        Schedule.upTo({
          times: ROUTE_POLL_MAX_ATTEMPTS,
          duration: Duration.millis(ROUTE_POLL_OVERALL_TIMEOUT_MS),
        })
      )
    ),
    Effect.catchTag('HarnessError', (error) =>
      Effect.fail(
        new HarnessError({
          message: `Route ${route} did not become ready at ${baseUrl} (last: ${error.message})`,
        })
      )
    )
  )

// ---------------------------------------------------------------------------
// Impeccable URL-mode scan
// ---------------------------------------------------------------------------

const IMPECCABLE_BIN = join(process.cwd(), 'node_modules', 'impeccable', 'cli', 'bin', 'cli.js')

/** The scanner process's own deadline; see `scanUrl`. */
const SCAN_TIMEOUT_MS = 120_000

/**
 * Run `impeccable detect --json <url>` and classify what came back.
 *
 * Routed through `CommandService` (SC2): a bounded, run-to-completion command
 * whose stdout is only needed once it exits. `throwOnError: false` because
 * Impeccable's exit-code contract is non-standard (0 = clean, 2 = findings
 * present) AND because it reports a failed navigation with exit 0 — so the
 * exit code alone cannot say whether the page was looked at.
 * `classifyScannerRun` reads all three outputs instead, and a run that did not
 * look comes back `invalid`, never as an empty findings list.
 *
 * Never fails for a per-page reason: one page that does not settle must not hide
 * the pages scanned after it. Only a process that cannot even be spawned fails.
 */
// Return type intentionally uninferred (same reason as `serializeReferenceApp`):
// the real R channel is `CommandService`.
const scanUrl = (invocation: DetectInvocation, chromiumPath: string) =>
  runCommand(['node', IMPECCABLE_BIN, ...invocation.args], {
    ...(invocation.cwd === undefined ? {} : { cwd: invocation.cwd }),
    env: {
      ...process.env,
      IMPECCABLE_BROWSER: chromiumPath,
      PUPPETEER_EXECUTABLE_PATH: chromiumPath,
    },
    // A full scan boots a Chromium instance, navigates (Impeccable's own
    // navigation budget is 30 s), and inspects computed styles for every
    // element; 2 minutes is comfortably above any run observed in practice
    // while still catching a genuinely wedged browser.
    timeout: SCAN_TIMEOUT_MS,
    throwOnError: false,
  }).pipe(
    Effect.map(classifyScannerRun),
    Effect.catchTag('CommandTimeoutError', () => Effect.succeed(scannerTimedOut(SCAN_TIMEOUT_MS)))
  )

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Scan an already-running server through the dev-route proxy. Boots no Sovrium
 * server — that is the point of `--url` — but holds the proxy for the length of
 * the scan (`Effect.scoped`).
 */
const scanExternalUrl = (
  url: string,
  chromiumPath: string,
  cookie: string | undefined,
  designDir: string | undefined
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const parsed = new URL(url)
      const proxy = yield* acquireScanProxy({
        upstreamOrigin: parsed.origin,
        ...(cookie === undefined ? {} : { cookie }),
      })
      const route = `${parsed.pathname}${parsed.search}`
      const scanned = proxiedScanUrl(url, proxy.origin)
      const outcome = yield* scanUrl(detectInvocation('url', designDir, scanned), chromiumPath)
      return toPageResult(
        { page: url, route, url },
        withDocumentStatus(outcome, proxy.documentStatus(route))
      )
    })
  )

/**
 * Boot the reference app behind a fixture target, scan its route, tear the server
 * down. `Effect.scoped` closes the boot's scope (server process + temp files) once
 * this Effect completes, on every exit path — success, an ordinary failure, a
 * timeout, or an interrupt. No proxy: the fixture server runs with
 * `NODE_ENV=development`, which does not mount the dev live-reload routes.
 */
const scanFixture = (target: PageTarget, chromiumPath: string, jsonMode: boolean) =>
  Effect.scoped(
    Effect.gen(function* () {
      const appSchemaJson = yield* serializeReferenceApp(target.exportName)
      const server = yield* bootServer(appSchemaJson)
      const baseUrl = `http://localhost:${server.port}`
      yield* waitForRoute(baseUrl, target.route)
      const scannedUrl = `${baseUrl}${target.route}`
      if (!jsonMode) console.log(`Scanning ${target.id} at ${scannedUrl}…`)
      const outcome = yield* scanUrl(
        detectInvocation('fixture', undefined, scannedUrl),
        chromiumPath
      )
      return toPageResult({ page: target.id, route: target.route }, outcome)
    })
  )

/**
 * Scan every target, in order — sequential, matching the fixture boots' historical
 * behaviour. `--app`'s rendered records are held for the whole run (`Effect.scoped`).
 */
const runReview = (targets: readonly ScanTarget[], options: CliOptions) =>
  Effect.scoped(
    Effect.gen(function* () {
      const chromiumPath = yield* resolveChromiumPath()
      if (!options.json) {
        console.log(`Design-system review — reusing Playwright Chromium:\n  ${chromiumPath}`)
      }
      const designDir =
        options.app === undefined ? undefined : yield* acquireDesignRecords(options.app)
      if (options.urls.length > 0 && designDir === undefined) printStderr(NO_DESIGN_SYSTEM_NOTICE)
      const results: PageResult[] = []
      for (const target of targets) {
        if (target.kind === 'url') {
          if (!options.json) console.log(`Scanning ${target.url}…`)
          results.push(yield* scanExternalUrl(target.url, chromiumPath, options.cookie, designDir))
          continue
        }
        results.push(yield* scanFixture(target.target, chromiumPath, options.json))
      }
      return results
    })
  )

/**
 * CLI entry point. Argument parsing stays outside the Effect program (SC1: it is
 * neither a process, network egress, nor a scoped resource), so a bad `--page`
 * or `--url` value throws synchronously here exactly as it always has — caught by
 * the `.catch` below via this function's `async` wrapper, same as before.
 */
async function runCli(): Promise<number> {
  const options = parseArgs(process.argv.slice(2))
  const targets = resolveTargets(options)

  const results = await Effect.runPromise(
    runReview(targets, options).pipe(Effect.provide(CommandServiceLive))
  )

  if (options.json) {
    console.log(JSON.stringify(results, null, 2))
    // stdout is the JSON document; the invalid lines still reach a human on stderr.
    for (const result of results) {
      if (result.invalid !== undefined) {
        printStderr(`${result.page}: ${formatInvalidLine(result.invalid)}`)
      }
    }
    printStderr(formatPageTally(results))
  } else {
    printHumanReport(results, BENIGN_ANTIPATTERNS)
  }

  return reviewExitCode(results, options.strict, BENIGN_ANTIPATTERNS)
}

// The pure CLI surface is exported for `review.test.ts`. Everything below it boots
// servers and browsers and is deliberately NOT exported.
export { parseArgs, resolveTargets, type CliOptions, type ScanTarget }

if (import.meta.main) {
  runCli()
    .then((exitCode) => process.exit(exitCode))
    .catch((error) => {
      printStderr(
        `Error: the design review could not complete.\n${
          error instanceof Error ? (error.stack ?? error.message) : String(error)
        }`
      )
      process.exit(1)
    })
}
