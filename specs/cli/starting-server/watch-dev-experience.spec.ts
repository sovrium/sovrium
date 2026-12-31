/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { startCliWithConfigFile, spawnProductionCli } from '@/specs/fixtures/cli'
import { TEST_SERVER_BIND_HOST } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * The port a `sovrium start` banner says it bound (`→ http://localhost:N` or
 * `[server] listening on http://localhost:N`), or `null` before one is printed.
 *
 * Every server in this file boots on `PORT=0` and reads its port back from this
 * line. Reserving a "free" port up front — bind 0, read it, close, hand the
 * number to a CLI that binds later — is a time-of-check/time-of-use race: under
 * a loaded sweep another worker takes the port in the gap, and since a `PORT`
 * set on purpose refuses a busy port, the boot dies with "Port N is in use;
 * refusing to start". `PORT=0` cannot lose that race, and it does not weaken the
 * stability criterion: a reload rebinds the port the listener ACTUALLY holds,
 * never the requested 0 (`restartServer` in `src/cli/commands/reload-restart.ts`), so a
 * reload that drifted would still leave the boot port dead.
 */
function boundPortIn(text: string): string | null {
  return text.match(/http:\/\/[^:\s]+:(\d+)/)?.[1] ?? null
}

/**
 * E2E Tests for `sovrium start --watch` Dev Experience
 *
 * Source: src/infrastructure/css/cache/css-cache-service.ts,
 *         src/infrastructure/css/compiler.ts, src/cli/commands/reload-server.ts,
 *         src/infrastructure/server/server.ts,
 *         src/presentation/api/server/dev-reload-routes.ts,
 *         src/presentation/render/page/page-body-scripts.tsx
 *
 * Behavior under test:
 * - A config edit that changes authored `className`s (but not the theme) must be
 *   reflected in `/assets/output.css` after a --watch reload.
 * - A content edit is reflected in the served HTML after reload.
 * - With SOVRIUM_DEV_NO_CACHE=1, edits are reflected without a restart.
 * - A --watch reload keeps the SAME port (never the silent port-0 fallback).
 * - A dev-only SSE endpoint `/__sovrium_dev/reload` exists in dev, 404 in prod.
 * - The dev live-reload <script> is injected in dev HTML, absent in production.
 *
 * The in-process hot swap and the split it forces (DEV-010..013):
 * - A render-only edit swaps the request handler into the LIVE listener: the
 *   already-open `/__sovrium_dev/reload` stream survives and carries a pushed
 *   `{"type":"reload"}`, and no `[server] stopped` appears in the reload.
 * - A structural edit (a table, an automation, an auth strategy) still takes
 *   the full-restart path, and the watcher names the key that forced it.
 * - `X-Sovrium-Config` keeps identifying the running config across a swap.
 * - The page-search index is rebuilt on every reload, not only at boot.
 *
 * The CSS-recompile specs (DEV-001/003) run with `SOVRIUM_CSS_FILE=''` (unset,
 * so the precompiled fast path is skipped) and `SOVRIUM_FORCE_NATIVE_FREE_CSS=1`
 * (the native-free compiler, which scans authored classes and avoids
 * Tailwind-oxide's memory cost). The cache key itself is also covered by the
 * unit suite in `css-cache-service.test.ts`.
 */

interface WatchReloadResult {
  readonly bootUrl: string
  readonly url: string
  readonly output: string
  readonly cleanup: () => void
}

/**
 * Spawn the CLI in `--watch` mode, wait for the watcher to be ready, mutate the
 * config via `mutate`, wait for the reload to complete, then return the bound
 * URL and the full process output. Mirrors the proven CLI-START-WATCH-003 harness.
 */
async function withWatchReload(
  configPath: string,
  mutate: () => Promise<void>,
  extraEnv: Record<string, string> = {}
): Promise<WatchReloadResult> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  // A private `.sovrium/` tree: left unset, the child resolves `./.sovrium`
  // against the checkout, and a database an earlier run left there fails this
  // boot's migrations.
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-'))
  const serverProcess = spawn(...sovriumArgv(['start', configPath, '--watch']), {
    stdio: 'pipe',
    env: {
      ...process.env,
      PORT: '0',
      SOVRIUM_BIND_HOST: TEST_SERVER_BIND_HOST,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
        SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
      }),
      ...extraEnv,
    },
  })

  const cleanup = () => {
    serverProcess.kill()
    void rm(lockDir, { recursive: true, force: true }).catch(() => {})
    void rm(dataDir, { recursive: true, force: true }).catch(() => {})
  }

  return new Promise<WatchReloadResult>((resolve) => {
    const buf: string[] = []
    let watchReady = false
    // `bootUrl` is the FIRST port the banner announced; `url` follows every
    // later announcement (a full-restart reload prints its listening line again),
    // so a reload that drifted shows up as the two disagreeing.
    let bootUrl = ''
    let url = ''

    const handle = (data: Buffer) => {
      const text = data.toString()
      buf.push(text)

      const port = boundPortIn(text)
      if (port) {
        url = `http://${TEST_SERVER_BIND_HOST}:${port}`
        if (!bootUrl) bootUrl = url
      }

      if (!watchReady && text.includes('[watch] Watching')) {
        watchReady = true
        setTimeout(() => void mutate(), 500)
      }
      // Resolve WITHOUT killing the process so the caller can fetch the live,
      // reloaded server. The caller invokes `cleanup()` once it has asserted.
      if (watchReady && text.includes('[watch] Server reloaded')) {
        resolve({ bootUrl, url, output: buf.join(''), cleanup })
      }
    }

    serverProcess.stdout?.on('data', handle)
    serverProcess.stderr?.on('data', handle)
    setTimeout(() => {
      resolve({ bootUrl, url, output: buf.join(''), cleanup })
    }, 20_000)
  })
}

/**
 * Budget for one save to be visible on the wire: from the moment the config
 * write resolves to the first HTTP 200 whose body carries the new content.
 *
 * The budget is NOT all reload. `RELOAD_DEBOUNCE_MS` in `start.ts` is 300 ms and
 * it is spent INSIDE this window — the clock starts when the write resolves, and
 * the scheduler waits out its settle window before it does anything at all. So
 * 400 ms buys the reload itself about 100 ms, which an in-process handler swap
 * can meet and a stop/rebind cycle (230-260 ms of server time alone, before the
 * port-release probe) cannot. The number therefore holds only while the live
 * listener is hot-swapped.
 *
 * On a warm machine with the harness's precompiled-CSS fast path the restart
 * path can come close to this number, so a pass here does not prove the hot
 * swap: DEV-010, DEV-011 and DEV-012 do. The debounce is the dominant term, so a
 * measurement that sits beside the ceiling rather than well under it is
 * scheduler latency, not reload latency.
 *
 * It is asserted in BOTH the @spec and the @regression run: a budget nobody runs
 * is not a budget, and a reload that silently regresses to multi-second latency
 * must fail.
 */
const RELOAD_VISIBLE_BUDGET_MS = 400

/**
 * How long to keep polling for the reloaded content. Well above the budget on
 * purpose, so a slow runner fails with a real measured number ("took 3140ms")
 * rather than with a truncated one that hides how far off it was.
 */
const RELOAD_VISIBLE_DEADLINE_MS = 20_000

/**
 * Silence window used to decide a reload BURST is over. `withWatchReload` above
 * resolves on the FIRST `[watch] Server reloaded` and stops reading, so it is
 * structurally blind to a SECOND reload arriving moments later — precisely what
 * CLI-START-WATCH-DEV-008 rules out. That test therefore uses its own reader,
 * which keeps collecting until the process has been quiet for this long.
 */
const RELOAD_QUIET_MS = 2500

interface WatchedProcess {
  readonly url: string
  readonly output: () => string
  readonly cleanup: () => Promise<void>
}

/**
 * Spawn `sovrium start <config> --watch` on `PORT=0` and resolve once the
 * watcher is ready, with the URL of the port the banner announced. Unlike
 * `withWatchReload`, this returns while the process is still streaming: the
 * caller owns the timing of the edit and decides for itself when the output is
 * complete.
 *
 * The URL captured here stays valid across the edit because a reload rebinds
 * the port the listener holds, not the requested 0 (see {@link boundPortIn}).
 */
async function bootWatcher(
  configPath: string,
  extraEnv: Record<string, string> = {}
): Promise<WatchedProcess> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-'))
  const child = spawn(...sovriumArgv(['start', configPath, '--watch']), {
    stdio: 'pipe',
    env: {
      ...process.env,
      PORT: '0',
      SOVRIUM_BIND_HOST: TEST_SERVER_BIND_HOST,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
        SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
      }),
      ...extraEnv,
    },
  })

  const chunks: string[] = []
  const handle = (data: Buffer) => {
    chunks.push(data.toString())
  }
  child.stdout?.on('data', handle)
  child.stderr?.on('data', handle)

  const cleanup = async () => {
    child.kill()
    await Promise.all([
      rm(lockDir, { recursive: true, force: true }),
      rm(dataDir, { recursive: true, force: true }),
    ]).catch(() => {})
  }

  try {
    const port = await new Promise<string>((resolve, reject) => {
      const poll = setInterval(() => {
        const text = chunks.join('')
        const bound = boundPortIn(text)
        if (bound && text.includes('[watch] Watching')) {
          clearInterval(poll)
          resolve(bound)
        }
      }, 50)
      child.on('exit', (code) => {
        clearInterval(poll)
        reject(new Error(`CLI exited (${code}) before the watcher was ready:\n${chunks.join('')}`))
      })
      setTimeout(() => {
        clearInterval(poll)
        reject(new Error(`Watcher not ready after 30s:\n${chunks.join('')}`))
      }, 30_000).unref()
    })
    return {
      url: `http://${TEST_SERVER_BIND_HOST}:${port}`,
      output: () => chunks.join(''),
      cleanup,
    }
  } catch (error) {
    await cleanup()
    throw error
  }
}

/**
 * Wait until the watched process has produced no output for `quietMs` AND has
 * reloaded at least once, or until the deadline passes. Observing the whole
 * burst — rather than its first line — is what makes a second, unwanted reload
 * detectable at all.
 */
async function waitForQuiet(
  watched: WatchedProcess,
  quietMs: number,
  deadlineMs: number
): Promise<string> {
  const deadline = Date.now() + deadlineMs
  let previous = ''
  let stableSince = Date.now()
  while (Date.now() < deadline) {
    const current = watched.output()
    if (current !== previous) {
      previous = current
      stableSince = Date.now()
    } else if (Date.now() - stableSince >= quietMs && current.includes('[watch] Server reloaded')) {
      return current
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return watched.output()
}

/** Fetch the root page, treating a refused connection (mid-reload) as empty. */
async function fetchBody(url: string): Promise<string> {
  return fetch(url)
    .then((response) => (response.ok ? response.text() : ''))
    .catch(() => '')
}

/**
 * Read the opening bytes of an SSE stream, accumulating until the `connected`
 * preamble event has arrived (or the timeout fires), then abort the request.
 * Returns the RAW wire text — protocol field lines included — because the
 * `retry:` field under test is an SSE protocol field that no `EventSource` API
 * surfaces to a script. Asserting it therefore requires reading the body.
 */
async function readSseOpening(url: string, timeoutMs = 10_000): Promise<string> {
  const controller = new AbortController()
  const abortTimer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'text/event-stream' },
    })
    const body = response.body
    if (!body) throw new Error(`SSE response carried no body (status ${response.status})`)
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    while (!text.includes('"type":"connected"')) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
    return text
  } finally {
    clearTimeout(abortTimer)
    controller.abort()
  }
}

/** A one-page config whose only variable is the text the page serves. */
const pageServing = (name: string, text: string): string =>
  JSON.stringify({
    name,
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: text }] }],
  })

/**
 * CLI-START-WATCH-DEV-007 — the SSE preamble must carry a short `retry:` delay.
 *
 * GIVEN a dev server serving `/__sovrium_dev/reload`
 * WHEN a client opens the stream and reads its opening bytes
 * THEN the wire text carries a `retry:` field of at most 500 ms.
 *
 * Why this is the assertion: the browser client only notices a new server
 * `generation` on RECONNECT, and with no `retry:` field a browser falls back to
 * its own default (3 s in Chrome) — three seconds of pure waiting bolted onto
 * every save. The field is SSE protocol, not data, so it is unreachable from
 * `EventSource`; the stream body is the only place it can be observed.
 *
 * Extracted so the @spec and @regression runs assert the identical thing.
 */
async function expectShortSseRetryDelay(): Promise<void> {
  const configPath = await createTempConfigFile(
    JSON.stringify({ name: 'dev-reload-retry-app' }),
    'json'
  )
  try {
    const dev = await startCliWithConfigFile(configPath, { port: 0 })
    try {
      const wire = await readSseOpening(`${dev.url}/__sovrium_dev/reload`)

      // Positive control: we really read an SSE preamble, so a missing `retry:`
      // below means the field is absent — not that the body was empty or 404.
      expect(wire).toContain('"type":"connected"')

      const retry = wire.match(/^retry: (\d+)$/m)
      expect(
        retry,
        `no "retry:" field in the SSE preamble:\n${JSON.stringify(wire)}`
      ).not.toBeNull()
      expect(Number(retry?.[1])).toBeLessThanOrEqual(500)
    } finally {
      await dev.cleanup()
    }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * CLI-START-WATCH-DEV-008 — a formatter's second write must not reload twice.
 *
 * GIVEN a watched config serving `ONE_RELOAD_BEFORE`
 * WHEN the file is written twice 400 ms apart — an editor save followed by a
 *      format-on-save rewriting the same content, the everyday case
 * THEN once the process falls quiet, exactly ONE `[watch] Server reloaded` line
 *      has been printed, and the served HTML carries the new content.
 *
 * 400 ms is chosen to sit ABOVE any debounce window a reasonable implementation
 * would use, so the second write genuinely arrives while the first reload is
 * still in flight. Coalescing it therefore requires a re-entrance guard (one
 * catch-up reload after the in-flight one), not a longer timer.
 */
async function expectSingleReloadForFormatterSave(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-single-reload-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageServing('single-reload-app', 'ONE_RELOAD_BEFORE'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath)
    try {
      const after = pageServing('single-reload-app', 'ONE_RELOAD_AFTER')
      await writeFile(configPath, after, 'utf-8')
      await new Promise((resolve) => setTimeout(resolve, 400))
      // The formatter rewrites the same bytes — a second `change` event, no
      // semantic change. The operator saved once and expects one reload.
      await writeFile(configPath, after, 'utf-8')

      const output = await waitForQuiet(watched, RELOAD_QUIET_MS, 60_000)
      const reloads = output.match(/\[watch] Server reloaded/g) ?? []
      expect(
        reloads,
        `expected ONE reload for one logical save, saw ${reloads.length}:\n${output}`
      ).toHaveLength(1)

      // And the single reload actually took effect — a lone reload that served
      // stale HTML would satisfy the count while failing the operator.
      const html = await fetchBody(watched.url)
      expect(html).toContain('ONE_RELOAD_AFTER')
      expect(html).not.toContain('ONE_RELOAD_BEFORE')
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-WATCH-DEV-009 — a save must be on the wire inside the budget.
 *
 * GIVEN a watched config serving `BUDGET_BEFORE`, proven served
 * WHEN the config is rewritten to serve `BUDGET_AFTER`
 * THEN the first HTTP 200 carrying the new content arrives less than
 *      `RELOAD_VISIBLE_BUDGET_MS` after the write resolved.
 *
 * This is a deliberate TIMING assertion, and the only one in this file. Two
 * devices keep it honest. It polls every 25 ms rather than sleeping and then
 * fetching once, so the measured number is the real time-to-visible and not a
 * rounding of the sleep. And it takes a positive control first — the page must
 * serve the OLD text and not the new one before the clock starts — because
 * without it a body that happened to already contain the marker would pass in a
 * few milliseconds while proving nothing.
 *
 * A slow runner fails loudly with the measured elapsed time in the message.
 *
 * See the budget constant for the arithmetic, and for why a pass here is not
 * what proves the hot swap.
 */
async function expectEditServedWithinBudget(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-reload-budget-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageServing('reload-budget-app', 'BUDGET_BEFORE'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath)
    try {
      const initial = await fetchBody(watched.url)
      expect(initial).toContain('BUDGET_BEFORE')
      expect(initial).not.toContain('BUDGET_AFTER')

      const startedAt = Date.now()
      await writeFile(configPath, pageServing('reload-budget-app', 'BUDGET_AFTER'), 'utf-8')

      let elapsedMs = -1
      const deadline = Date.now() + RELOAD_VISIBLE_DEADLINE_MS
      while (Date.now() < deadline) {
        if ((await fetchBody(watched.url)).includes('BUDGET_AFTER')) {
          elapsedMs = Date.now() - startedAt
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 25))
      }

      expect(
        elapsedMs,
        `the edit never reached the wire within ${RELOAD_VISIBLE_DEADLINE_MS}ms:\n${watched.output()}`
      ).toBeGreaterThan(-1)
      expect(
        elapsedMs,
        `a saved edit took ${elapsedMs}ms to reach the wire, over the ${RELOAD_VISIBLE_BUDGET_MS}ms phase-2 budget`
      ).toBeLessThan(RELOAD_VISIBLE_BUDGET_MS)
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * An SSE stream held open across a reload, reading in the background.
 *
 * `readSseOpening` above reads the preamble and then aborts, which is right for
 * DEV-007 (the `retry:` field is in the first bytes) and useless for DEV-010,
 * whose entire question is what happens to a stream that is STILL OPEN when the
 * config changes. So this variant keeps pumping and records two things the
 * caller needs: everything the server has sent, and whether the stream ended.
 */
interface LiveSseStream {
  /** Everything received so far, raw wire text. */
  readonly wire: () => string
  /** True once the stream closed or errored — i.e. the connection dropped. */
  readonly ended: () => boolean
  readonly close: () => Promise<void>
}

async function openLiveSseStream(url: string): Promise<LiveSseStream> {
  const controller = new AbortController()
  const response = await fetch(url, {
    signal: controller.signal,
    headers: { Accept: 'text/event-stream' },
  })
  const body = response.body
  if (!body) throw new Error(`SSE response carried no body (status ${response.status})`)

  const reader = body.getReader()
  const decoder = new TextDecoder()
  const received: string[] = []
  let closed = false
  let ended = false

  const pump = (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) {
          ended = true
          break
        }
        received.push(decoder.decode(value, { stream: true }))
      }
    } catch {
      // An aborted read (our own `close()`) and a server-side drop land here
      // alike. `closed` distinguishes them: only the latter is an `ended`
      // the caller should count against the implementation.
      if (!closed) ended = true
    }
  })()

  // Let the preamble arrive before returning, so a caller that asserts on it
  // is not racing the first chunk.
  const preambleDeadline = Date.now() + 10_000
  while (Date.now() < preambleDeadline && !received.join('').includes('"type":"connected"')) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }

  return {
    wire: () => received.join(''),
    ended: () => ended,
    close: async () => {
      closed = true
      controller.abort()
      await pump.catch(() => {})
    },
  }
}

/** Wait for `needle` to appear in the watched process output, or give up. */
async function waitForOutput(
  watched: WatchedProcess,
  needle: string,
  deadlineMs: number
): Promise<boolean> {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    if (watched.output().includes(needle)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

/**
 * The slice of watcher output between the line announcing a reload and the line
 * reporting it finished — i.e. exactly what the reload printed about itself.
 *
 * Returns `undefined` when either marker is missing, so a caller cannot mistake
 * "the reload never announced itself" for "the reload printed nothing between
 * the markers". The distinction is the difference between a real assertion and
 * one that passes on an empty string.
 */
function reloadLogWindow(output: string): string | undefined {
  const start = output.indexOf('[watch] Config changed')
  if (start === -1) return undefined
  const end = output.indexOf('[watch] Server reloaded', start)
  if (end === -1) return undefined
  return output.slice(start, end)
}

/**
 * A config declaring a `search-input` with `scope: 'page'` (the indexer's activation gate — the
 * gate keys on the SCOPE, not the type, so a box that publishes on a channel
 * would NOT fire it) plus however many extra public pages the caller wants indexed.
 */
const searchApp = (extraPages: ReadonlyArray<unknown>): string =>
  JSON.stringify({
    name: 'search-reload-app',
    pages: [
      {
        name: 'home',
        path: '/',
        components: [
          { type: 'search-input', scope: 'page' },
          { type: 'text', content: 'home body' },
        ],
      },
      ...extraPages,
    ],
  })

/** A page-serving config that also declares a table, for the restart-path spec. */
const pageAndTable = (name: string, text: string, tableName?: string): string =>
  JSON.stringify({
    name,
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: text }] }],
    ...(tableName
      ? { tables: [{ name: tableName, fields: [{ name: 'email', type: 'single-line-text' }] }] }
      : {}),
  })

/**
 * CLI-START-WATCH-DEV-010 — a render-only edit must not drop the SSE stream.
 *
 * GIVEN a watched config serving `HOTSWAP_BEFORE`, with a browser-equivalent
 *       client holding `/__sovrium_dev/reload` open
 * WHEN only the page's text content changes — a render-only edit, the most
 *      common save a developer makes
 * THEN the SAME connection stays open and receives a pushed message whose JSON
 *      `type` is `reload`; the served HTML carries the new text; and the
 *      watcher's own reload output contains no `[server] stopped`.
 *
 * Why the stream, and not just the HTML: a page learns a new server exists by
 * RECONNECTING and seeing a changed generation, which only works when the old
 * server dies. When the listener survives a reload there is no reconnect to
 * carry the news, so the news has to be PUSHED — and a spec that checked only
 * the served HTML would pass against an implementation that hot-swapped
 * correctly and left every open browser tab showing stale content forever.
 *
 * Three assertions, each closing a different way of passing vacuously:
 *  - the preamble was read, so we know the stream was genuinely established
 *    and a later absence means absence rather than a 404;
 *  - the stream did not end, which is what a restart breaks (the listener
 *    closes and the reader errors);
 *  - `[server] stopped` is absent from the reload's own log window, and the
 *    window is asserted to EXIST rather than defaulting to empty.
 */
async function expectHotSwapKeepsSseStream(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-hot-swap-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageServing('hot-swap-app', 'HOTSWAP_BEFORE'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath)
    try {
      const before = await fetchBody(watched.url)
      expect(before).toContain('HOTSWAP_BEFORE')

      const stream = await openLiveSseStream(`${watched.url}/__sovrium_dev/reload`)
      try {
        // Positive control: the stream really opened and spoke SSE. Without
        // this, every later assertion could be satisfied by a dead socket.
        expect(
          stream.wire(),
          `the dev reload stream never sent its "connected" preamble:\n${JSON.stringify(stream.wire())}`
        ).toContain('"type":"connected"')

        await writeFile(configPath, pageServing('hot-swap-app', 'HOTSWAP_AFTER'), 'utf-8')
        expect(
          await waitForOutput(watched, '[watch] Server reloaded', 60_000),
          `the watcher never reported a reload:\n${watched.output()}`
        ).toBe(true)

        // Give the push a moment to arrive on the already-open stream.
        const messageDeadline = Date.now() + 10_000
        while (Date.now() < messageDeadline && !stream.wire().includes('"type":"reload"')) {
          await new Promise((resolve) => setTimeout(resolve, 50))
        }

        // THEN: the connection survived the reload…
        expect(
          stream.ended(),
          `the dev reload stream was dropped by the reload; wire so far:\n${JSON.stringify(stream.wire())}`
        ).toBe(false)

        // …and carried the news itself, rather than relying on a reconnect.
        const dataLines = stream
          .wire()
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice('data: '.length))
        const types = dataLines.flatMap((line) => {
          try {
            const parsed: unknown = JSON.parse(line)
            const type = (parsed as { readonly type?: unknown } | null)?.type
            return typeof type === 'string' ? [type] : []
          } catch {
            return []
          }
        })
        expect(
          types,
          `no {"type":"reload"} message arrived on the open stream; saw ${JSON.stringify(types)}`
        ).toContain('reload')

        // THEN: the edit is genuinely live, not merely announced.
        const after = await fetchBody(watched.url)
        expect(after).toContain('HOTSWAP_AFTER')
        expect(after).not.toContain('HOTSWAP_BEFORE')

        // THEN: the reload never tore the listener down. Asserting on the
        // WINDOW rather than the whole transcript matters — `[server] stopped`
        // legitimately appears elsewhere (the process is killed at cleanup).
        const window = reloadLogWindow(watched.output())
        expect(
          window,
          `could not find a "[watch] Config changed" → "[watch] Server reloaded" window in:\n${watched.output()}`
        ).toBeDefined()
        expect(
          window,
          `the reload stopped the server instead of swapping it in place:\n${window}`
        ).not.toContain('[server] stopped')
      } finally {
        await stream.close()
      }
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-WATCH-DEV-011 — a structural edit must take the full-restart path.
 *
 * GIVEN a watched config serving `RESTART_BEFORE` and declaring no tables
 * WHEN a table is added (and the page text changed in the same save)
 * THEN the watcher announces `[watch] Config changed (tables) — full restart…`,
 *      the listener really is torn down and rebound (`[server] stopped`, then a
 *      SECOND `[server] listening on`), the port is unchanged, and the new
 *      content is served.
 *
 * The counterpart to DEV-010, and the reason the classifier has to exist. Some
 * of what boot installs cannot be re-installed in place — a table means new
 * columns and new record routes, and the running server was built without
 * either. So this save must NOT be hot-swapped, and the operator must be told
 * WHY this particular save cost them a teardown when the last one did not.
 *
 * The save deliberately touches a hot key (`pages`) as well, because the
 * interesting classifier case is the mixed one: restart wins, and the reason
 * names the key that forced it rather than the harmless one that came along.
 *
 * Uses a JSON config so the diff is exactly the two keys and nothing else — a
 * `.ts` root is bundled before comparison and would leave the diff dependent on
 * the bundler's output.
 */
async function expectStructuralEditFullyRestarts(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-full-restart-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageAndTable('full-restart-app', 'RESTART_BEFORE'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath)
    try {
      const before = await fetchBody(watched.url)
      expect(before).toContain('RESTART_BEFORE')

      // Exactly one listener has been announced so far — the boot. Captured as
      // a control so the "a second one appeared" assertion below means what it
      // says.
      const listeningAtBoot = (watched.output().match(/\[server] listening on/g) ?? []).length
      expect(listeningAtBoot).toBe(1)

      await writeFile(
        configPath,
        pageAndTable('full-restart-app', 'RESTART_AFTER', 'contacts'),
        'utf-8'
      )
      expect(
        await waitForOutput(watched, '[watch] Server reloaded', 90_000),
        `the watcher never reported a reload:\n${watched.output()}`
      ).toBe(true)

      const output = watched.output()

      // THEN: the watcher named the restart AND the key that forced it.
      expect(
        output,
        `expected a "(tables) — full restart" announcement, saw:\n${output}`
      ).toContain('[watch] Config changed (tables) — full restart…')

      // THEN: it really was a restart, not a relabelled hot swap.
      expect(output).toContain('[server] stopped')
      expect((output.match(/\[server] listening on/g) ?? []).length).toBeGreaterThanOrEqual(2)

      // THEN: on the SAME port — a restart that drifts orphans the open tab
      // exactly as a port-0 fallback would (the guarantee DEV-004 pins).
      expect(output).toContain(`${new URL(watched.url).port}`)
      const after = await fetchBody(watched.url)
      expect(after).toContain('RESTART_AFTER')
      expect(after).not.toContain('RESTART_BEFORE')
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-WATCH-DEV-012 — a hot swap must keep the config header honest.
 *
 * GIVEN a watched config whose responses carry `X-Sovrium-Config: <hash A>`
 * WHEN a render-only edit is hot-swapped in
 * THEN responses still carry an `X-Sovrium-Config` header, and its value is a
 *      different hash.
 *
 * The header is how an operator or a deployment tool answers "which config is
 * this server actually running?" from any HTTP response, without the admin API.
 * A swap that changed what the server serves while leaving the header saying
 * the old thing would make that answer wrong — quietly, and in the direction
 * that matters, since the whole point of the header is to detect a change.
 *
 * BOTH halves are asserted. A reload that did not thread the new hash into the
 * swapped app would serve no header at all, and a lone `not.toBe(before)` would
 * PASS on `null`, so the PRESENCE of the header is asserted first.
 */
async function expectConfigHeaderChangesAfterHotSwap(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-config-header-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageServing('config-header-app', 'HEADER_BEFORE'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath)
    try {
      const before = await fetch(watched.url)
      const hashBefore = before.headers.get('x-sovrium-config')
      // Positive control: the header is emitted at all on this build, so a
      // missing header after the swap is the swap's doing.
      expect(hashBefore, 'the booted server emitted no X-Sovrium-Config header').toBeTruthy()

      await writeFile(configPath, pageServing('config-header-app', 'HEADER_AFTER'), 'utf-8')
      expect(
        await waitForOutput(watched, '[watch] Server reloaded', 60_000),
        `the watcher never reported a reload:\n${watched.output()}`
      ).toBe(true)

      // Prove the swap actually took, so the header assertions are about a
      // server that really is running the new config.
      const html = await fetchBody(watched.url)
      expect(html).toContain('HEADER_AFTER')

      const after = await fetch(watched.url)
      const hashAfter = after.headers.get('x-sovrium-config')
      expect(
        hashAfter,
        'the reloaded server stopped emitting X-Sovrium-Config entirely — the config hash is not carried across a reload'
      ).toBeTruthy()
      expect(
        hashAfter,
        `X-Sovrium-Config did not change across a config edit (still ${hashAfter})`
      ).not.toBe(hashBefore)
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-WATCH-DEV-013 — a reload must rebuild the page-search index.
 *
 * GIVEN a watched config declaring a page-scoped `search-input`, whose prebuilt
 *       index at `/sovrium-search/index.json` lists only `/`
 * WHEN a save adds a second public page
 * THEN the new page is served AND appears in the index.
 *
 * The search index is a BUILD ARTIFACT, not a lazily-computed response:
 * `handleStartCommand` runs `prebuildSearchIndex` once, before boot, writing
 * `sovrium-search/index.json` into the public directory, and the static-asset
 * route then serves it as an ordinary file. The reload path must therefore
 * re-run it: without that, a page added under `--watch` renders correctly and
 * stays unfindable, silently, because the search box works and simply returns
 * nothing.
 *
 * The assertion is on the index CONTENT rather than on the file's mtime or on
 * the indexer having been invoked: what the developer needs is that searching
 * finds the page, and the served JSON is the closest observable to that.
 *
 * Deliberately paired with a hot-key edit (`pages`), so it pins the harder of
 * the two cases: a full restart re-enters `handleStartCommand`'s neighbourhood
 * and could pick the indexer up almost by accident, whereas a hot swap has to
 * re-run it on purpose. The criterion is "after every reload", not "after a
 * restart".
 */
async function expectSearchIndexRebuiltAfterReload(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-search-reload-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, searchApp([]), 'utf-8')
  try {
    // The pre-boot indexer runs a full static generation, so this boot is
    // slower than every other watcher in this file.
    const watched = await bootWatcher(configPath)
    try {
      const indexUrl = `${watched.url}/sovrium-search/index.json`
      const initial = await fetch(indexUrl)
      expect(
        initial.status,
        'the page-search index was not served — the page-scope activation gate did not fire'
      ).toBe(200)
      const indexBefore = await initial.text()
      // Positive controls: the index really indexed the existing page, and the
      // page we are about to add is genuinely absent from it beforehand.
      expect(indexBefore).toContain('"url":"/"')
      expect(indexBefore).not.toContain('zebraguide')

      await writeFile(
        configPath,
        searchApp([
          {
            name: 'zebraguide',
            path: '/zebraguide',
            components: [{ type: 'text', content: 'zebra guide body' }],
          },
        ]),
        'utf-8'
      )
      expect(
        await waitForOutput(watched, '[watch] Server reloaded', 120_000),
        `the watcher never reported a reload:\n${watched.output()}`
      ).toBe(true)

      // The page itself is live — so a missing index entry is the indexer's
      // omission, not a reload that never happened.
      const pageResponse = await fetch(`${watched.url}/zebraguide`)
      expect(pageResponse.status).toBe(200)

      // THEN: the index caught up with it.
      const indexAfter = await (await fetch(indexUrl)).text()
      expect(
        indexAfter,
        `the page-search index still lists only the pre-edit pages:\n${indexAfter}`
      ).toContain('/zebraguide')
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// ─── The browser learns a save was refused (DEV-014, DEV-015) ────────────────

/** A one-page config AppSchema refuses: no component type is spelled like this. */
const pageRefused = (name: string): string =>
  JSON.stringify({
    name,
    pages: [
      {
        name: 'home',
        path: '/',
        components: [{ type: 'no-such-component-type', content: 'This save must be refused' }],
      },
    ],
  })

/**
 * The credential a mistyped `env:` block hands the decoder.
 *
 * `EXAMPLE` rather than a realistic key shape, so the string is greppable in a
 * failure message and never reads as a real secret loose in the tree.
 */
const PUSHED_SECRET = 'sk_live_EXAMPLE'

/**
 * A refused config whose refusal MESSAGE carries a credential.
 *
 * `env:` is a list of declarations; written as a mapping it fails the decode, and
 * `reportInput: true` renders the rejected value into the terminal's message — which for an
 * `env:` block is a credential by definition. The
 * published finding carries the shape alone.
 */
const pageRefusedCarryingASecret = (name: string): string =>
  JSON.stringify({
    name,
    env: { STRIPE_SECRET_KEY: PUSHED_SECRET },
    pages: [
      {
        name: 'home',
        path: '/',
        components: [{ type: 'text', content: 'This save must be refused' }],
      },
    ],
  })

/** Every `data:` payload on an SSE wire that parses as a JSON object. */
const sseMessages = (wire: string): readonly Readonly<Record<string, unknown>>[] =>
  wire
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .flatMap((line) => {
      try {
        const parsed: unknown = JSON.parse(line.slice('data: '.length))
        return typeof parsed === 'object' && parsed !== null
          ? [parsed as Readonly<Record<string, unknown>>]
          : []
      } catch {
        return []
      }
    })

/** Poll the wire until it carries `needle`, or give up. */
async function waitForWire(
  stream: LiveSseStream,
  needle: string,
  budgetMs: number
): Promise<boolean> {
  const deadline = Date.now() + budgetMs
  while (Date.now() < deadline) {
    if (stream.wire().includes(needle)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

/**
 * CLI-START-WATCH-DEV-014 — a REFUSED save must reach the open stream.
 *
 * GIVEN a watched config serving `REFUSAL_BEFORE`, with a browser-equivalent
 *       client holding `/__sovrium_dev/reload` open
 * WHEN a save declares a component type AppSchema does not have, so the reload
 *      is refused and the last-good server keeps serving
 * THEN the SAME connection receives a pushed message whose `type` is `error`,
 *      carrying at least one finding with the offending `path`, a `message`
 *      and the accepted `type` values — while the served HTML is unchanged.
 *
 * ## Why the page has to be told at all
 *
 * A refusal is the one outcome the browser cannot infer. A successful save
 * changes what is served; a failed BOOT drops the connection. A refusal does
 * neither: the last-good server keeps answering 200 with a perfectly good page,
 * which is correct behaviour and the worst possible signal. Every channel the
 * page already has — the served HTML, the liveness of its own socket, the
 * `generation` token — reports "nothing to see", and the only place the news
 * exists is a terminal the person this product is for is not looking at.
 *
 * ## Why this asserts on the WIRE rather than on rendered output
 *
 * DEV-015 covers what is painted. Here the raw stream is read directly so an
 * absent message is provably absent rather than merely unrendered: the two
 * failures need different fixes, and a single browser-level spec could not tell
 * them apart. The preamble assertion is the positive control that makes a later
 * absence mean something — without it, a dead socket would satisfy it.
 */
async function expectRefusedSaveToPushFindings(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-refusal-channel-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageServing('refusal-channel-app', 'REFUSAL_BEFORE'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath)
    try {
      const before = await fetchBody(watched.url)
      expect(before).toContain('REFUSAL_BEFORE')

      const stream = await openLiveSseStream(`${watched.url}/__sovrium_dev/reload`)
      try {
        // Positive control: the stream genuinely opened and spoke SSE.
        expect(
          stream.wire(),
          `the dev reload stream never sent its "connected" preamble:\n${JSON.stringify(stream.wire())}`
        ).toContain('"type":"connected"')

        await writeFile(configPath, pageRefused('refusal-channel-app'), 'utf-8')
        expect(
          await waitForOutput(watched, 'Sovrium refused this configuration', 60_000),
          `the save was never refused, so this run cannot say what a refusal pushes:\n${watched.output()}`
        ).toBe(true)

        await waitForWire(stream, '"type":"error"', 15_000)

        // THEN: the connection survived — a refusal never touches the listener.
        expect(
          stream.ended(),
          `the refused save dropped the dev reload stream; wire so far:\n${JSON.stringify(stream.wire())}`
        ).toBe(false)

        const messages = sseMessages(stream.wire())
        const types = messages.map((message) => message.type)
        expect(
          types,
          `no {"type":"error"} message arrived on the open stream, so the page has no way to ` +
            `learn the save was thrown away; saw ${JSON.stringify(types)}`
        ).toContain('error')

        const errorMessage = messages.find((message) => message.type === 'error') ?? {}
        const findings = Array.isArray(errorMessage.findings)
          ? (errorMessage.findings as readonly Readonly<Record<string, unknown>>[])
          : []
        expect(
          findings.length,
          `the error message carries no findings, so the page could only say "something is ` +
            `wrong":\n${JSON.stringify(errorMessage)}`
        ).toBeGreaterThan(0)

        const paths = findings.map((finding) => finding.path)
        expect(
          paths,
          `no finding names the offending path; published paths were ${JSON.stringify(paths)}`
        ).toContain('pages[0].components[0]')
        expect(typeof findings[0]?.message).toBe('string')

        const first = findings[0]
        const accepted = Array.isArray(first?.accepted)
          ? (first.accepted as readonly unknown[]).filter(
              (value): value is string => typeof value === 'string'
            )
          : []
        expect(
          accepted,
          `the finding lists no accepted values, so the page can say what is wrong and not ` +
            `what to write instead`
        ).toContain('customHTML')

        // THEN: the last-good server is untouched — which is exactly why the
        // page needed telling, and why HTTP alone could never tell it.
        const after = await fetchBody(watched.url)
        expect(after).toContain('REFUSAL_BEFORE')
      } finally {
        await stream.close()
      }
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-WATCH-DEV-015 — the refusal must be VISIBLE, and must clear itself.
 *
 * GIVEN a real browser page loaded from a watched dev server serving
 *       `OVERLAY_BEFORE`
 * WHEN a save AppSchema refuses arrives
 * THEN an overlay appears naming the offending path, the rejected value and an
 *      accepted one, WITH the last-good page still rendered behind it
 * AND   the next accepted save clears the overlay and shows the new content.
 *
 * ## Why a browser, when DEV-014 already reads the message
 *
 * A message that arrives and paints nothing is invisible, and invisible is
 * indistinguishable from absent to the person the desktop app exists for. The
 * two criteria fail for different reasons and one can be right while the other
 * is wrong, so they are split — and only this one can fail on "the client
 * script ignored a message it received".
 *
 * ## Three things asserted, and one deliberately not
 *
 * The path, the rejected value and an accepted value are the three facts that
 * let someone make the next edit correctly. `customHTML` is the accepted-value
 * probe because it is a real component type that appears nowhere else on this
 * page, so the assertion cannot pass on incidental text.
 *
 * The last-good content is asserted STILL VISIBLE, and that is this criterion's
 * version of "the previous version is still running": a behavioural fact rather
 * than a sentence. The reassurance COPY is deliberately not pinned — it belongs
 * to whoever writes the surface, and a spec that froze its wording would make a
 * better sentence into a failing test.
 *
 * ## Why the clearing half is in the same criterion
 *
 * An overlay that never goes away is worse than no overlay: the page underneath
 * keeps working, so the reader is left with a permanent alarm over a healthy
 * app and no way to tell it is stale. The next accepted save already reloads
 * the page, so clearing is free — which is exactly why it would go untested if
 * it were not asserted here.
 */
async function expectRefusedSaveToPaintAnOverlay(page: Page): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-refusal-overlay-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageServing('refusal-overlay-app', 'OVERLAY_BEFORE'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath)
    try {
      await page.goto(watched.url)

      // Two positive controls. The page rendered the config under test…
      await expect(page.getByText('OVERLAY_BEFORE')).toBeVisible()
      // …and the dev client that would paint the overlay is actually on it, so
      // an absent overlay below means the message was ignored rather than that
      // the whole dev-reload surface was missing (DEV-006 owns that fence).
      expect(
        await page.content(),
        `the dev live-reload client is not injected, so nothing on this page could paint an ` +
          `overlay and this run says nothing about DEV-015`
      ).toContain('/assets/dev-reload.js')

      await writeFile(configPath, pageRefused('refusal-overlay-app'), 'utf-8')
      expect(
        await waitForOutput(watched, 'Sovrium refused this configuration', 60_000),
        `the save was never refused:\n${watched.output()}`
      ).toBe(true)

      const overlay = page.locator('[data-sovrium-dev-overlay]')
      await expect(
        overlay,
        'no error overlay appeared: the page still shows a working app and gives its reader ' +
          'no sign that the edit they just made was thrown away'
      ).toBeVisible({ timeout: 20_000 })

      await expect(overlay).toContainText('pages[0].components[0]')
      await expect(overlay).toContainText('no-such-component-type')
      await expect(overlay).toContainText('customHTML')

      // THEN: the app underneath is still running, and still visible.
      await expect(
        page.getByText('OVERLAY_BEFORE'),
        'the overlay replaced the running app instead of sitting over it — the previous ' +
          'version IS still serving, and hiding it tells the reader otherwise'
      ).toBeVisible()

      // AND: the next accepted save clears it.
      await writeFile(configPath, pageServing('refusal-overlay-app', 'OVERLAY_AFTER'), 'utf-8')
      expect(
        await waitForOutput(watched, '[watch] Server reloaded', 60_000),
        `the corrected save never reloaded:\n${watched.output()}`
      ).toBe(true)

      await expect(page.getByText('OVERLAY_AFTER')).toBeVisible({ timeout: 30_000 })
      await expect(
        overlay,
        'the overlay survived a successful save: a permanent alarm over a healthy app is ' +
          'worse than no alarm at all'
      ).toHaveCount(0)
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-WATCH-DEV-016 — the pushed findings carry no config VALUE.
 *
 * GIVEN a watched config serving `PUSH_BEFORE`, with a browser-equivalent client
 *       holding `/__sovrium_dev/reload` open
 * WHEN a save writes `env:` as a mapping holding `sk_live_EXAMPLE`, so the
 *      reload is refused with the value inside the decoder's message
 * THEN the pushed `{"type":"error"}` message still carries findings naming the
 *      expected type and the offending key — and the credential appears nowhere
 *      on the wire.
 *
 * ## What this channel may carry
 *
 * The stream exists for the page in the developer's browser, so what it pushes is
 * the diagnosis alone: where the config is wrong and what shape belongs there.
 *
 * ## Why the value is asserted absent from the raw wire, not the parsed message
 *
 * A finding could equally arrive through a field this spec does not know to look
 * at — `sourceFile`, a future `got`, an `accepted` entry built from input. The
 * promise is about what crosses the socket, so the assertion is too. That also
 * makes it survive a reshaping of the payload, which a per-field check would not.
 *
 * ## Why the `accepted` half is NOT asserted here
 *
 * CLI-START-WATCH-DEV-014 already pins that the pushed findings carry a path, a
 * message and the accepted values; repeating it would be measuring that criterion
 * from a second place. What this one adds is the two facts DEV-014 cannot see:
 * that the diagnosis survives the strip, and that the value does not.
 */
async function expectRefusedSaveNotToPushConfigValues(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-refusal-secret-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageServing('refusal-secret-app', 'PUSH_BEFORE'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath)
    try {
      expect(await fetchBody(watched.url)).toContain('PUSH_BEFORE')

      const stream = await openLiveSseStream(`${watched.url}/__sovrium_dev/reload`)
      try {
        // Positive control: the stream genuinely opened and spoke SSE. Without
        // it, a dead socket would satisfy every absence below.
        expect(
          stream.wire(),
          `the dev reload stream never sent its "connected" preamble:\n${JSON.stringify(stream.wire())}`
        ).toContain('"type":"connected"')

        await writeFile(configPath, pageRefusedCarryingASecret('refusal-secret-app'), 'utf-8')
        expect(
          await waitForOutput(watched, 'Sovrium refused this configuration', 60_000),
          `the save was never refused, so this run cannot say what a refusal pushes:\n${watched.output()}`
        ).toBe(true)

        // Control: the terminal still echoes the value. The operator reading it
        // wrote the file, and this is what proves a message carrying the value
        // was produced at all — so its absence from the wire means it was
        // removed rather than never rendered.
        expect(
          watched.output(),
          `the terminal no longer echoes the rejected value, so the absence below cannot ` +
            `distinguish "the push stripped it" from "no message ever carried it" ` +
            `(reportInput in decode-app-config.ts)`
        ).toContain(PUSHED_SECRET)

        await waitForWire(stream, '"type":"error"', 15_000)

        const messages = sseMessages(stream.wire())
        const error = messages.find((message) => message.type === 'error')
        expect(
          error,
          `no {"type":"error"} message arrived, so the emptiness of the stream rather than any ` +
            `stripping would explain the absence below; saw ` +
            `${JSON.stringify(messages.map((message) => message.type))}`
        ).toBeDefined()

        const findings = (error?.findings ?? []) as readonly Readonly<Record<string, unknown>>[]
        expect(
          findings.length,
          `the pushed error carried no findings:\n${JSON.stringify(error)}`
        ).toBeGreaterThan(0)

        // AND: the diagnosis survives the strip — what shape belongs, and where.
        const text = findings.map((finding) => String(finding.message ?? '')).join('\n')
        expect(text, `the pushed findings no longer name the expected type:\n${text}`).toContain(
          'Expected array'
        )
        expect(
          text,
          `the pushed findings no longer name the offending key, so the overlay can say that ` +
            `something is wrong and not where:\n${text}`
        ).toContain('env')

        // THEN: the credential never crossed the socket.
        expect(
          stream.wire(),
          `the dev reload stream pushed the config's own credential to every client holding it ` +
            `open — an endpoint that takes no credential and is mounted on every local run:\n` +
            `${stream.wire()}`
        ).not.toContain(PUSHED_SECRET)
      } finally {
        await stream.close()
      }
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** A one-table config: deals with a name, a value, and any extra fields. */
const formulaEvolutionConfig = (extraFields: readonly Record<string, unknown>[]) =>
  JSON.stringify({
    name: 'formula-evolution-app',
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'value', type: 'decimal' },
          ...extraFields,
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  })

/**
 * CLI-START-WATCH-DEV-017 — a table holding a formula column keeps evolving.
 *
 * GIVEN a watched SQLite config with a `deals` table and one deal worth 1200
 * WHEN a save adds a formula column `value_with_tax = value * 1.2`
 * THEN it applies and serves 1440 (the control)
 * WHEN a second save adds an ordinary `notes` column to the same table
 * THEN it applies too: no "duplicate column" refusal, a second reload, a deal
 *      created with notes returns them, and the formula still computes.
 *
 * The migration diff must see the formula column among the table's columns.
 * Read as missing, it would be re-added on every later migration of its table,
 * and both a reload and a cold `sovrium start` would fail on the duplicate
 * name.
 *
 * `DATABASE_URL` is cleared so the spawned CLI takes its zero-config SQLite
 * default whatever the suite exported; `bootWatcher` gives it a fresh data dir.
 */
async function expectFieldAddedBesideFormulaColumnApplies(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-formula-evolution-'))
  const configPath = join(dir, 'app.json')
  const FORMULA = {
    id: 3,
    name: 'value_with_tax',
    type: 'formula',
    formula: 'value * 1.2',
    resultType: 'decimal',
  }
  await writeFile(configPath, formulaEvolutionConfig([]), 'utf-8')
  try {
    const watched = await bootWatcher(configPath, { DATABASE_URL: '' })
    try {
      const created = await fetch(`${watched.url}/api/tables/deals/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { name: 'Harbor renewal', value: 1200 } }),
      })
      expect(created.status).toBe(201)

      // WHEN: the first save adds the formula column
      await writeFile(configPath, formulaEvolutionConfig([FORMULA]), 'utf-8')
      await waitForQuiet(watched, RELOAD_QUIET_MS, 60_000)

      // THEN (control): it is served, computed over the existing row
      const afterFormula = (await (
        await fetch(`${watched.url}/api/tables/deals/records`)
      ).json()) as { records: { fields: Record<string, unknown> }[] }
      expect(Number(afterFormula.records[0]?.fields['value_with_tax'])).toBe(1440)
      const beforeSecondSave = watched.output().length

      // WHEN: the second save adds an ordinary column beside it
      await writeFile(
        configPath,
        formulaEvolutionConfig([FORMULA, { id: 4, name: 'notes', type: 'long-text' }]),
        'utf-8'
      )
      const output = await waitForQuiet(watched, RELOAD_QUIET_MS, 60_000)
      const secondSave = output.slice(beforeSecondSave)

      // THEN: the reload applied — no duplicate-column refusal, no restore
      expect(secondSave, secondSave).not.toContain('duplicate column')
      expect(secondSave, secondSave).not.toContain('Reload failed')
      expect(secondSave, secondSave).toContain('[watch] Server reloaded')

      // AND: the new column is served, and the formula still computes
      const noted = await fetch(`${watched.url}/api/tables/deals/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: { name: 'Northwind expansion', value: 500, notes: 'Signed at the offsite' },
        }),
      })
      expect(noted.status).toBe(201)
      const body = (await noted.json()) as { fields: Record<string, unknown> }
      expect(body.fields['notes']).toBe('Signed at the offsite')
      expect(Number(body.fields['value_with_tax'])).toBe(600)
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * A contact page that places a top-level form by `formRef`; the only variable
 * is the text the form carries — its field label and its error message.
 */
const formRefServing = (version: string): string =>
  JSON.stringify({
    name: 'contact-desk',
    forms: [
      {
        id: 1,
        name: 'contact',
        title: 'Contact the desk',
        submitTo: { storeSubmission: true },
        onError: { type: 'message', message: `We could not send your message (${version})` },
        fields: [
          {
            kind: 'standalone',
            name: 'email',
            inputType: 'email',
            label: `Your email address (${version})`,
            required: true,
          },
        ],
      },
    ],
    pages: [{ name: 'home', path: '/', components: [{ type: 'form', formRef: 'contact' }] }],
  })

/**
 * CLI-START-WATCH-DEV-018 — a form edit reaches the cached page that embeds it.
 *
 * GIVEN a watched config whose home page places the `contact` form by
 *       `formRef`, read twice so its render is cached (`X-Render-Cache: hit`)
 * WHEN a save changes only the form's field label and error message
 * THEN the next read of the page is a cache miss carrying the new label and
 *      message, and none of the old ones.
 *
 * A `formRef` draws the form's labels and texts into the page, so the form is
 * part of what the page renders. The form's own route is read too, as the
 * control that the reload took: it shows the new text either way.
 */
async function expectFormEditReachesCachedPage(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-formref-cache-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, formRefServing('V1'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath)
    try {
      const first = await fetch(watched.url)
      expect(await first.text()).toContain('Your email address (V1)')
      const cached = await fetch(watched.url)
      // Positive control: the page is cacheable and was served from the cache,
      // so a fresh render after the edit is the reload's doing.
      expect(cached.headers.get('x-render-cache')).toBe('hit')
      await cached.text()

      await writeFile(configPath, formRefServing('V2'), 'utf-8')
      expect(
        await waitForOutput(watched, '[watch] Server reloaded', 60_000),
        `the watcher never reported a reload:\n${watched.output()}`
      ).toBe(true)

      // Control: the form's own route already serves the edited form.
      const formRoute = await fetchBody(`${watched.url}/forms/contact`)
      expect(formRoute).toContain('Your email address (V2)')

      const after = await fetch(watched.url)
      const html = await after.text()
      expect(after.headers.get('x-render-cache')).toBe('miss')
      expect(html).toContain('Your email address (V2)')
      expect(html).toContain('We could not send your message (V2)')
      expect(html).not.toContain('Your email address (V1)')
      expect(html).not.toContain('We could not send your message (V1)')
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * A two-page config: a home page whose text is the only variable, and a
 * `/decisions` page gated by `requires: ['decisions']`. The config declares no
 * `decisions`, so the gated page must never be registered.
 */
const gatedPageServing = (text: string): string =>
  JSON.stringify({
    name: 'requires-across-reload',
    pages: [
      { name: 'home', path: '/', components: [{ type: 'text', content: text }] },
      {
        name: 'decisions',
        path: '/decisions',
        requires: ['decisions'],
        components: [{ type: 'text', content: 'GATED_DECISIONS_PAGE' }],
      },
    ],
  })

/**
 * CLI-START-WATCH-DEV-019 — a hot reload keeps the pages a missing capability hides.
 *
 * GIVEN a watched config whose `/decisions` page requires `decisions`, which the
 *       config does not declare, so the page answers 404 at boot
 * WHEN a save changes only the home page's text (a `pages` edit, the hot path)
 * THEN the home page serves the new text AND `/decisions` still answers 404.
 *
 * A cold boot and a full-restart reload both drop unmet pages before the routes are
 * built; the in-place swap hands the listener the same served app. The home-page
 * text is the control proving the swap took, and the absence of `[server] stopped`
 * proves it was the in-place swap and not a restart.
 */
async function expectHotReloadKeepsUnmetPagesHidden(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-requires-reload-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, gatedPageServing('GATE_BEFORE'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath)
    try {
      // Positive control: the ungated page is served, so a 404 is the gate's doing.
      expect(await fetchBody(watched.url)).toContain('GATE_BEFORE')
      const before = await fetch(`${watched.url}/decisions`)
      expect(before.status, 'the gated page was served at boot').toBe(404)
      expect(await before.text()).not.toContain('GATED_DECISIONS_PAGE')

      const bootTranscript = watched.output().length
      await writeFile(configPath, gatedPageServing('GATE_AFTER'), 'utf-8')
      expect(
        await waitForOutput(watched, '[watch] Server reloaded', 60_000),
        `the watcher never reported a reload:\n${watched.output()}`
      ).toBe(true)

      // The swap took: the home page serves the edited text.
      expect(await fetchBody(watched.url)).toContain('GATE_AFTER')
      // And it was the in-place swap, not a teardown and rebind.
      expect(
        watched.output().slice(bootTranscript),
        'the reload restarted the server, so it did not exercise the hot path'
      ).not.toContain('[server] stopped')

      const after = await fetch(`${watched.url}/decisions`)
      const html = await after.text()
      expect(after.status, 'the hot reload served a page whose requirement is unmet').toBe(404)
      expect(html).not.toContain('GATED_DECISIONS_PAGE')
    } finally {
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * A newsroom whose drafts only its editors read, whose sign-ups are editors,
 * and whose `homeText` and `intakeAsksForFile` say what a save changed.
 */
const newsroomServing = (homeText: string, intakeAsksForFile = false): string =>
  JSON.stringify({
    name: 'newsroom-switches-app',
    auth: {
      allowSignUp: true,
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'editor', level: 30 }],
      defaultRole: 'editor',
      apiKeys: true,
    },
    tables: [
      {
        id: 1,
        name: 'posts',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-select', options: ['Draft', 'Published'] },
          { id: 3, name: 'press_kit', type: 'single-attachment' },
        ],
        permissions: { read: 'all', create: ['editor'] },
        rowLevelPermissions: {
          read: {
            when: { field: 'status', operator: 'eq', value: 'Published' },
            exemptRoles: ['editor'],
          },
        },
      },
    ],
    ...(intakeAsksForFile
      ? {
          forms: [
            {
              id: 1,
              name: 'press-intake',
              title: 'Send us your press kit',
              submitTo: { table: 'posts' },
              fields: [
                { kind: 'table-field', column: 'title', label: 'Headline', required: true },
                { kind: 'table-field', column: 'press_kit', label: 'Press kit' },
              ],
            },
          ],
        }
      : {}),
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en', title: 'Newsroom', description: 'Newsroom' },
        components: [{ type: 'text', content: homeText }],
      },
    ],
  })

/**
 * CLI-START-WATCH-DEV-020 — a hot reload is held to the operator's switches.
 *
 * GIVEN a watched newsroom on a machine with API keys and file questions off,
 *       whose drafts its editors read through `exemptRoles`
 * WHEN a save changes only the home page's text (the in-place swap)
 * THEN the key endpoints still answer 404 and the editor still reads the draft
 * WHEN a save then adds a form asking for a file
 * THEN the save is refused naming the variable, and no such form is served.
 */
async function expectHotReloadKeepsOperatorSwitches(
  newContext: (options: { baseURL: string }) => Promise<APIRequestContext>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-switches-reload-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, newsroomServing('SWITCHES_BEFORE'), 'utf-8')
  try {
    const watched = await bootWatcher(configPath, {
      SOVRIUM_API_KEYS: 'off',
      SOVRIUM_FORM_FILE_UPLOADS: 'off',
    })
    const editor = await newContext({ baseURL: watched.url })
    try {
      // GIVEN: Maëlle signs up (an editor) and writes a draft
      const signedUp = await editor.post('/api/auth/sign-up/email', {
        data: {
          name: 'Maëlle Editor',
          email: 'maelle@newsroom.example',
          password: 'Maelle-Edits-2026!',
        },
      })
      expect(signedUp.status()).toBe(200)
      const draft = await editor.post('/api/tables/posts/records', {
        data: { fields: { title: 'Harbour strike: what we know', status: 'Draft' } },
      })
      expect(draft.status()).toBe(201)
      const readsDraft = async () =>
        (await (await editor.get('/api/tables/posts/records')).text()).includes(
          'Harbour strike: what we know'
        )
      const keyCreate = async () =>
        (await editor.post('/api/auth/api-key/create', { data: { name: 'Wire feed' } })).status()

      // Controls at boot: the exemption opens the draft, the key switch closes the endpoint
      expect(await readsDraft(), 'the editor reads her draft at boot').toBe(true)
      expect(await keyCreate(), 'the key endpoint answers 404 at boot').toBe(404)

      // WHEN: a save changes only the home page's text
      const bootTranscript = watched.output().length
      await writeFile(configPath, newsroomServing('SWITCHES_AFTER'), 'utf-8')
      expect(
        await waitForOutput(watched, '[watch] Server reloaded', 60_000),
        `the watcher never reported a reload:\n${watched.output()}`
      ).toBe(true)
      expect(await fetchBody(watched.url)).toContain('SWITCHES_AFTER')
      expect(
        watched.output().slice(bootTranscript),
        'the reload restarted the server, so it did not exercise the hot path'
      ).not.toContain('[server] stopped')

      // THEN: the switches and the exemption hold on the swapped configuration
      expect(await keyCreate(), 'API keys came back after a hot reload').toBe(404)
      expect(await readsDraft(), 'the exemption vanished after a hot reload').toBe(true)

      // WHEN: a save adds a form asking for a file
      const beforeIntake = watched.output().length
      await writeFile(configPath, newsroomServing('SWITCHES_AFTER', true), 'utf-8')

      // THEN: the save is refused naming the variable, and no such form is served
      expect(
        await waitForOutput(watched, 'SOVRIUM_FORM_FILE_UPLOADS', 60_000),
        `the save adding a file question was not refused:\n${watched.output().slice(beforeIntake)}`
      ).toBe(true)
      const intake = await fetch(`${watched.url}/forms/press-intake`)
      expect(intake.status, 'a file question was served on a machine that takes none').toBe(404)
    } finally {
      await editor.dispose()
      await watched.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test.describe('US-CLI-STARTING-SERVER-WATCH-DEV-EXPERIENCE: CLI start --watch dev experience', () => {
  test(
    'CLI-START-WATCH-DEV-001: a className edit is reflected in /assets/output.css after reload',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a page whose only authored utility class is `p-4`
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'css-staleness-app',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'text', content: 'hi', props: { className: 'p-4' } }],
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: the className is edited to `p-8` and the server reloads.
        // Unset SOVRIUM_CSS_FILE (empty string is falsy → skips the precompiled
        // fast path) and force the native-free compiler so the authored `.p-8`
        // is actually compiled into /assets/output.css (avoids oxide OOM too).
        const { url, cleanup } = await withWatchReload(
          configPath,
          async () => {
            await writeFile(
              configPath,
              JSON.stringify({
                name: 'css-staleness-app',
                pages: [
                  {
                    name: 'home',
                    path: '/',
                    components: [{ type: 'text', content: 'hi', props: { className: 'p-8' } }],
                  },
                ],
              }),
              'utf-8'
            )
          },
          { SOVRIUM_FORCE_NATIVE_FREE_CSS: '1', SOVRIUM_CSS_FILE: '' }
        )

        try {
          // THEN: the freshly served CSS contains a rule for the NEW class. A cache
          // keyed on the theme alone would return the stale stylesheet.
          const css = await (await fetch(`${url}/assets/output.css`)).text()
          expect(css).toContain('.p-8')
        } finally {
          cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-DEV-002: a content edit is reflected in served HTML after reload',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a page whose text content is `ORIGINAL_TEXT`
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'content-edit-app',
          pages: [
            { name: 'home', path: '/', components: [{ type: 'text', content: 'ORIGINAL_TEXT' }] },
          ],
        }),
        'json'
      )

      try {
        // WHEN: the content is edited to `UPDATED_TEXT` and the server reloads
        const { url, cleanup } = await withWatchReload(configPath, async () => {
          await writeFile(
            configPath,
            JSON.stringify({
              name: 'content-edit-app',
              pages: [
                {
                  name: 'home',
                  path: '/',
                  components: [{ type: 'text', content: 'UPDATED_TEXT' }],
                },
              ],
            }),
            'utf-8'
          )
        })

        try {
          // THEN: the freshly served HTML shows the new content, not the old.
          const html = await (await fetch(url)).text()
          expect(html).toContain('UPDATED_TEXT')
          expect(html).not.toContain('ORIGINAL_TEXT')
        } finally {
          cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-DEV-003: SOVRIUM_DEV_NO_CACHE bypasses the CSS cache',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a page whose only authored utility class is `m-2`
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'dev-no-cache-app',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'text', content: 'hi', props: { className: 'm-2' } }],
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: SOVRIUM_DEV_NO_CACHE=1 is set and the class is edited to `m-6`.
        // With the dev cache bypass, an edit is reflected without relying on the
        // reload-time cache clear. Run with NO precompiled CSS so it truly compiles.
        const { url, cleanup } = await withWatchReload(
          configPath,
          async () => {
            await writeFile(
              configPath,
              JSON.stringify({
                name: 'dev-no-cache-app',
                pages: [
                  {
                    name: 'home',
                    path: '/',
                    components: [{ type: 'text', content: 'hi', props: { className: 'm-6' } }],
                  },
                ],
              }),
              'utf-8'
            )
          },
          { SOVRIUM_DEV_NO_CACHE: '1', SOVRIUM_FORCE_NATIVE_FREE_CSS: '1', SOVRIUM_CSS_FILE: '' }
        )

        try {
          // THEN: the freshly served CSS contains the new class rule.
          const css = await (await fetch(`${url}/assets/output.css`)).text()
          expect(css).toContain('.m-6')
        } finally {
          cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-DEV-004: a --watch reload keeps the same port',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a server started in watch mode on the port the kernel gave it
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'port-stability-app', description: 'before' }),
        'json'
      )

      try {
        // WHEN: the config is edited and the server reloads
        const { bootUrl, url, cleanup } = await withWatchReload(configPath, async () => {
          await writeFile(
            configPath,
            JSON.stringify({ name: 'port-stability-app', description: 'after' }),
            'utf-8'
          )
        })

        try {
          // THEN: the reloaded server is still reachable on the ORIGINAL port
          // (never a fresh port that would orphan the browser tab).
          expect(bootUrl).toMatch(/:\d+$/)
          expect(url).toBe(bootUrl)
          const res = await fetch(`${bootUrl}/`)
          expect(res.status).toBeGreaterThanOrEqual(200)
        } finally {
          cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-DEV-005: dev reload SSE endpoint exists in dev, 404 in production',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a minimal config served in both dev and production modes
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'dev-reload-endpoint-app' }),
        'json'
      )

      try {
        // WHEN/THEN (dev, NODE_ENV unset): the endpoint streams Server-Sent Events.
        // `PORT=0`: the kernel picks the port and the fixture reads it back from
        // the banner, so concurrent workers can neither collide on the default
        // port nor race for a reserved one.
        const dev = await startCliWithConfigFile(configPath, { port: 0 })
        try {
          const devRes = await fetch(`${dev.url}/__sovrium_dev/reload`)
          expect(devRes.headers.get('content-type')).toContain('text/event-stream')
        } finally {
          await dev.cleanup()
        }

        // WHEN/THEN (production): the route is not mounted at all (404).
        const prod = await spawnProductionCli(configPath, {
          ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
            cssFile: process.env.TEST_PRECOMPILED_CSS_PATH,
          }),
        })
        try {
          const prodRes = await fetch(`${prod.url}/__sovrium_dev/reload`)
          expect(prodRes.status).toBe(404)
        } finally {
          await prod.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-DEV-006: dev reload script is in dev HTML, absent in production',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a page rendered in both dev and production modes
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'dev-reload-script-app',
          pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: 'hi' }] }],
        }),
        'json'
      )

      try {
        // WHEN/THEN (dev): the live-reload script tag is injected into the HTML.
        // `PORT=0`: the kernel picks the port and the fixture reads it back from
        // the banner, so concurrent workers can neither collide on the default
        // port nor race for a reserved one.
        const dev = await startCliWithConfigFile(configPath, { port: 0 })
        try {
          const devHtml = await (await fetch(dev.url)).text()
          expect(devHtml).toContain('/assets/dev-reload.js')
        } finally {
          await dev.cleanup()
        }

        // WHEN/THEN (production): the live-reload script is absent.
        const prod = await spawnProductionCli(configPath, {
          ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
            cssFile: process.env.TEST_PRECOMPILED_CSS_PATH,
          }),
        })
        try {
          const prodHtml = await (await fetch(prod.url)).text()
          expect(prodHtml).not.toContain('/assets/dev-reload.js')
        } finally {
          await prod.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-DEV-007: the dev reload SSE stream sets a short reconnect delay',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a dev server serving the live-reload SSE endpoint
      // WHEN: a client opens the stream and reads its opening bytes
      // THEN: the preamble carries a `retry:` field of at most 500ms, so a browser
      // reconnects promptly instead of falling back to its own multi-second default.
      await expectShortSseRetryDelay()
    }
  )

  test(
    'CLI-START-WATCH-DEV-008: two writes 400ms apart reload the server exactly once',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a watched config serving `ONE_RELOAD_BEFORE`
      // WHEN: the file is written twice 400ms apart — an editor save, then a
      // format-on-save rewriting the same bytes
      // THEN: exactly ONE `[watch] Server reloaded` line is printed, and the served
      // HTML carries the new content.
      await expectSingleReloadForFormatterSave()
    }
  )

  test(
    'CLI-START-WATCH-DEV-009: a saved edit is served within the reload budget',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a watched config proven to be serving `BUDGET_BEFORE`
      // WHEN: the config is rewritten to serve `BUDGET_AFTER`
      // THEN: the first response carrying the new content arrives less than
      // `RELOAD_VISIBLE_BUDGET_MS` after the write resolved.
      await expectEditServedWithinBudget()
    }
  )

  test(
    'CLI-START-WATCH-DEV-010: a render-only edit swaps in place and pushes reload over the open SSE stream',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a watched config serving `HOTSWAP_BEFORE`, with a client holding the
      // live-reload SSE stream open
      // WHEN: only the page's text content changes — a render-only edit
      // THEN: the SAME connection stays open and receives a pushed `reload` message,
      // the served HTML carries the new text, and the reload logs no `[server] stopped`.
      await expectHotSwapKeepsSseStream()
    }
  )

  test(
    'CLI-START-WATCH-DEV-011: adding a table takes the full-restart path and says so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: a watched config serving `RESTART_BEFORE` and declaring no tables
      // WHEN: a table is added, alongside a page-text change in the same save
      // THEN: the watcher announces `(tables) — full restart`, the listener really is
      // torn down and rebound on the SAME port, and the new content is served.
      await expectStructuralEditFullyRestarts()
    }
  )

  test(
    'CLI-START-WATCH-DEV-012: X-Sovrium-Config changes across a hot swap',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a watched config whose responses carry an `X-Sovrium-Config` hash
      // WHEN: a render-only edit is hot-swapped in
      // THEN: responses still carry the header, and its value is a different hash.
      await expectConfigHeaderChangesAfterHotSwap()
    }
  )

  test(
    'CLI-START-WATCH-DEV-013: a reload rebuilds the page-search index',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // The page-scope search gate runs a full static generation before boot, and
      // again after the reload.
      test.setTimeout(300_000)
      // GIVEN: a watched config whose prebuilt page-search index lists only `/`
      // WHEN: a save adds a second public page
      // THEN: the new page is served AND appears in the served search index.
      await expectSearchIndexRebuiltAfterReload()
    }
  )

  test(
    'CLI-START-WATCH-DEV-014: a refused save pushes its findings down the open SSE stream',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: a watched config serving REFUSAL_BEFORE, with a client holding
      //        `/__sovrium_dev/reload` open and its preamble already read.
      // WHEN: a save declares a component type AppSchema does not have, so the
      //       reload is refused and the last-good server keeps serving 200.
      // THEN: the same connection receives `{"type":"error","findings":[…]}`
      //       naming `pages[0].components[0]`, carrying a message and the
      //       accepted type values — and the served HTML is unchanged.
      await expectRefusedSaveToPushFindings()
    }
  )

  test(
    'CLI-START-WATCH-DEV-015: a refused save paints an overlay over the still-running page, and the next good save clears it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: a real browser page loaded from a watched dev server serving
      //        OVERLAY_BEFORE, with the dev client injected.
      // WHEN: a save AppSchema refuses arrives.
      // THEN: an overlay names the path, the rejected value and an accepted
      //       one, while the last-good page is still rendered behind it.
      // AND: the next accepted save shows the new content and clears it.
      await expectRefusedSaveToPaintAnOverlay(page)
    }
  )

  test(
    'CLI-START-WATCH-DEV-016: the pushed findings name the offending key and expected type, never the value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: a watched config serving PUSH_BEFORE with a client holding
      //        `/__sovrium_dev/reload` open.
      // WHEN: a save writes `env:` as a mapping holding `sk_live_EXAMPLE`, so
      //       the reload is refused with the value inside the decoder's message.
      // THEN: the pushed `{"type":"error"}` still carries findings naming
      //       `Expected array` and `env`, the terminal still echoes the value
      //       (the control), and the credential never crosses the socket.
      await expectRefusedSaveNotToPushConfigValues()
    }
  )

  test(
    'CLI-START-WATCH-DEV-017: a field added to a table that holds a formula column applies without a duplicate-column error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a watched SQLite config with one deal worth 1200
      // WHEN: a save adds a formula column, then a second save adds a notes column
      // THEN: both reloads apply, the notes column is served and the formula still computes
      await expectFieldAddedBesideFormulaColumnApplies()
    }
  )

  test(
    'CLI-START-WATCH-DEV-018: a form edit reaches the cached page that embeds it by formRef',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: a watched config whose cached home page places the contact form by formRef
      // WHEN: a save changes only the form's field label and error message
      // THEN: the next read of the page is a cache miss carrying the new texts, none of the old
      await expectFormEditReachesCachedPage()
    }
  )

  test(
    'CLI-START-WATCH-DEV-019: a hot reload keeps a page whose requirement is unmet answering 404',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: a watched config whose /decisions page requires decisions, which it does not declare
      // WHEN: a save changes only the home page's text, which swaps the handler in place
      // THEN: the home page serves the new text and /decisions still answers 404
      await expectHotReloadKeepsUnmetPagesHidden()
    }
  )

  test(
    'CLI-START-WATCH-DEV-020: a hot reload is held to the operator switches as a start is: API keys stay off, a row rule exempt roles still read their rows, and a save adding a file question with file questions off is refused',
    { tag: ['@spec', '@domain:cli'] },
    async ({ playwright }) => {
      test.setTimeout(200_000)
      // GIVEN: a watched newsroom on a machine with API keys and file questions off,
      // whose drafts its editors read through exemptRoles
      // WHEN: a save changes only the home page's text, then a save adds a file question
      // THEN: keys stay off, the editor still reads her draft, and the file question is refused
      await expectHotReloadKeepsOperatorSwitches((options) =>
        playwright.request.newContext(options)
      )
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) ONE optimized integration test walking the DEV
  // acceptance criteria as test.step() sections. This test is process-spawn-bound —
  // each step spawns a fresh `bun run src/cli/index.ts start` cold start
  // (TypeScript compile + full server boot), and the watch steps additionally wait
  // for a reload cycle. The 240s budget aligns with the heaviest sibling CLI
  // regressions; it is a SAFETY budget, not a target (single-worker isolation
  // finishes in well under a minute).
  // ============================================================================
  test(
    'CLI-STARTING-SERVER-WATCH-DEV-EXPERIENCE-REGRESSION: watch dev-experience workflows function correctly',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, playwright }) => {
      test.setTimeout(720_000)
      // DEV-010 to DEV-013 each spawn their own watcher, DEV-013's page-scope search
      // gate runs a full static generation before boot AND again after the reload,
      // and one of the refusal pair drives a real browser. This is a SAFETY budget,
      // not a target.

      await test.step('CLI-START-WATCH-DEV-001: a className edit recompiles /assets/output.css', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'css-staleness-app',
            pages: [
              {
                name: 'home',
                path: '/',
                components: [{ type: 'text', content: 'hi', props: { className: 'p-4' } }],
              },
            ],
          }),
          'json'
        )
        try {
          const { url, cleanup } = await withWatchReload(
            configPath,
            async () => {
              await writeFile(
                configPath,
                JSON.stringify({
                  name: 'css-staleness-app',
                  pages: [
                    {
                      name: 'home',
                      path: '/',
                      components: [{ type: 'text', content: 'hi', props: { className: 'p-8' } }],
                    },
                  ],
                }),
                'utf-8'
              )
            },
            { SOVRIUM_FORCE_NATIVE_FREE_CSS: '1', SOVRIUM_CSS_FILE: '' }
          )
          try {
            const css = await (await fetch(`${url}/assets/output.css`)).text()
            expect(css).toContain('.p-8')
          } finally {
            cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-DEV-002: a content edit re-renders the served HTML', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'content-edit-app',
            pages: [
              { name: 'home', path: '/', components: [{ type: 'text', content: 'ORIGINAL_TEXT' }] },
            ],
          }),
          'json'
        )
        try {
          const { url, cleanup } = await withWatchReload(configPath, async () => {
            await writeFile(
              configPath,
              JSON.stringify({
                name: 'content-edit-app',
                pages: [
                  {
                    name: 'home',
                    path: '/',
                    components: [{ type: 'text', content: 'UPDATED_TEXT' }],
                  },
                ],
              }),
              'utf-8'
            )
          })
          try {
            const html = await (await fetch(url)).text()
            expect(html).toContain('UPDATED_TEXT')
            expect(html).not.toContain('ORIGINAL_TEXT')
          } finally {
            cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-DEV-003: SOVRIUM_DEV_NO_CACHE bypasses the CSS cache', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'dev-no-cache-app',
            pages: [
              {
                name: 'home',
                path: '/',
                components: [{ type: 'text', content: 'hi', props: { className: 'm-2' } }],
              },
            ],
          }),
          'json'
        )
        try {
          const { url, cleanup } = await withWatchReload(
            configPath,
            async () => {
              await writeFile(
                configPath,
                JSON.stringify({
                  name: 'dev-no-cache-app',
                  pages: [
                    {
                      name: 'home',
                      path: '/',
                      components: [{ type: 'text', content: 'hi', props: { className: 'm-6' } }],
                    },
                  ],
                }),
                'utf-8'
              )
            },
            { SOVRIUM_DEV_NO_CACHE: '1', SOVRIUM_FORCE_NATIVE_FREE_CSS: '1', SOVRIUM_CSS_FILE: '' }
          )
          try {
            const css = await (await fetch(`${url}/assets/output.css`)).text()
            expect(css).toContain('.m-6')
          } finally {
            cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-DEV-004: a reload keeps the port it bound', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({ name: 'port-stability-app', description: 'before' }),
          'json'
        )
        try {
          const { bootUrl, url, cleanup } = await withWatchReload(configPath, async () => {
            await writeFile(
              configPath,
              JSON.stringify({ name: 'port-stability-app', description: 'after' }),
              'utf-8'
            )
          })
          try {
            expect(bootUrl).toMatch(/:\d+$/)
            expect(url).toBe(bootUrl)
            const res = await fetch(`${bootUrl}/`)
            expect(res.status).toBeGreaterThanOrEqual(200)
          } finally {
            cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-DEV-005: dev SSE endpoint exists, 404 in production', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({ name: 'dev-reload-endpoint-app' }),
          'json'
        )
        try {
          // `PORT=0`, read back from the banner: no default-port collision, no race.
          const dev = await startCliWithConfigFile(configPath, { port: 0 })
          try {
            const devRes = await fetch(`${dev.url}/__sovrium_dev/reload`)
            expect(devRes.headers.get('content-type')).toContain('text/event-stream')
          } finally {
            await dev.cleanup()
          }
          const prod = await spawnProductionCli(configPath, {
            ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
              cssFile: process.env.TEST_PRECOMPILED_CSS_PATH,
            }),
          })
          try {
            const prodRes = await fetch(`${prod.url}/__sovrium_dev/reload`)
            expect(prodRes.status).toBe(404)
          } finally {
            await prod.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-DEV-006: dev reload script in dev HTML, absent in production', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'dev-reload-script-app',
            pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: 'hi' }] }],
          }),
          'json'
        )
        try {
          // `PORT=0`, read back from the banner: no default-port collision, no race.
          const dev = await startCliWithConfigFile(configPath, { port: 0 })
          try {
            const devHtml = await (await fetch(dev.url)).text()
            expect(devHtml).toContain('/assets/dev-reload.js')
          } finally {
            await dev.cleanup()
          }
          const prod = await spawnProductionCli(configPath, {
            ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
              cssFile: process.env.TEST_PRECOMPILED_CSS_PATH,
            }),
          })
          try {
            const prodHtml = await (await fetch(prod.url)).text()
            expect(prodHtml).not.toContain('/assets/dev-reload.js')
          } finally {
            await prod.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-DEV-007: the dev reload SSE stream sets a short reconnect delay', async () => {
        await expectShortSseRetryDelay()
      })

      await test.step('CLI-START-WATCH-DEV-008: two writes 400ms apart reload exactly once', async () => {
        await expectSingleReloadForFormatterSave()
      })

      // Timed, and deliberately kept in the regression run: a budget asserted only
      // in the @spec lane is not enforced by CI.
      await test.step('CLI-START-WATCH-DEV-009: a saved edit is served within the reload budget', async () => {
        await expectEditServedWithinBudget()
      })

      await test.step('CLI-START-WATCH-DEV-010: a render-only edit swaps in place and pushes reload over the open SSE stream', async () => {
        await expectHotSwapKeepsSseStream()
      })

      await test.step('CLI-START-WATCH-DEV-011: adding a table takes the full-restart path and says so', async () => {
        await expectStructuralEditFullyRestarts()
      })

      await test.step('CLI-START-WATCH-DEV-012: X-Sovrium-Config changes across a hot swap', async () => {
        await expectConfigHeaderChangesAfterHotSwap()
      })

      await test.step('CLI-START-WATCH-DEV-013: a reload rebuilds the page-search index', async () => {
        await expectSearchIndexRebuiltAfterReload()
      })

      await test.step('CLI-START-WATCH-DEV-014: a refused save pushes its findings down the open stream', async () => {
        await expectRefusedSaveToPushFindings()
      })

      await test.step('CLI-START-WATCH-DEV-015: a refused save paints an overlay, and the next good save clears it', async () => {
        await expectRefusedSaveToPaintAnOverlay(page)
      })

      {
        await test.step('CLI-STARTING-SERVER-WATCH-DEV-EXPERIENCE-REGRESSION-2: a refusal is pushed without the config value that caused it — CLI-START-WATCH-DEV-016: the pushed findings name the key and the expected type, not the credential', async () => {
          await expectRefusedSaveNotToPushConfigValues()
        })
      }

      {
        await test.step('CLI-STARTING-SERVER-WATCH-DEV-EXPERIENCE-REGRESSION-3: a developer keeps editing a table after giving it a formula — CLI-START-WATCH-DEV-017: a field added beside a formula column applies', async () => {
          await expectFieldAddedBesideFormulaColumnApplies()
        })
      }

      await test.step('CLI-START-WATCH-DEV-018: a form edit reaches the cached page that embeds it by formRef', async () => {
        await expectFormEditReachesCachedPage()
      })

      await test.step('CLI-START-WATCH-DEV-019: a hot reload keeps a page whose requirement is unmet answering 404', async () => {
        await expectHotReloadKeepsUnmetPagesHidden()
      })

      await test.step('CLI-START-WATCH-DEV-020: a hot reload is held to the operator switches as a start is', async () => {
        await expectHotReloadKeepsOperatorSwitches((options) =>
          playwright.request.newContext(options)
        )
      })
    }
  )
})
