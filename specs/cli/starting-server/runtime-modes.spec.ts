/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  captureCliOutput,
} from '@/specs/fixtures'
import {
  startCliWithConfigFile,
  startCliInDirectory,
  captureCliCommand,
  captureRuntimeOutput,
  spawnProductionCli,
} from '@/specs/fixtures/cli'
// The suite's `test`, with `startReloadableServer` for CLI-START-WATCH-016
import { test } from '@/specs/fixtures/config-reload'
import { TEST_SERVER_BIND_HOST } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for CLI Start Command - Runtime Modes
 *
 * Source: src/cli/index.ts, src/infrastructure/css/compiler.ts, src/infrastructure/server/server.ts
 *
 * Runtime Mode Behavior (environment variable, production, watch mode):
 * - Loads schema from APP_SCHEMA environment variable (inline JSON/YAML, remote URLs)
 * - Production reads pre-compiled CSS from .sovrium/output.css with runtime fallback
 * - Watch mode activates with --watch or -w flag and triggers hot reload on config changes
 * - File path argument takes precedence over environment variable
 * - Provides clear error messages for invalid inputs across all runtime modes
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (25 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

/**
 * Helper function to capture CLI output with environment variable.
 *
 * Uses smart output-pattern detection to kill the process as soon as initialization
 * completes, rather than waiting a fixed timeout. This reduces per-step time from
 * ~8s to ~1-2s for success cases and <1s for error cases.
 */
async function captureCliOutputWithEnv(
  env: Record<string, string>,
  args: string[] = []
): Promise<{ output: string; exitCode: number }> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  // A private `.sovrium/` tree, as every `specs/fixtures/cli` spawn gets: left
  // unset, the child resolves `./.sovrium` against the checkout, and a database
  // an earlier run left there fails this boot's migrations.
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-'))
  return new Promise<{ output: string; exitCode: number }>((resolve) => {
    const proc = spawn(...sovriumArgv(['start', ...args]), {
      env: {
        ...process.env,
        SOVRIUM_LOCK_DIR: lockDir,
        SOVRIUM_DATA_DIR: dataDir,
        ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
          SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
        }),
        ...env,
      },
      stdio: 'pipe',
    })

    const outputBuffer: string[] = []
    let resolved = false

    const finish = (exitCode: number) => {
      if (!resolved) {
        resolved = true
        proc.kill()
        resolve({
          output: outputBuffer.join(''),
          exitCode,
        })
      }
    }

    const checkOutput = () => {
      const output = outputBuffer.join('')
      // Success: server started and printed its URL (arrow prefix distinguishes from error output)
      if (/→ http:\/\/localhost:\d+/.test(output)) {
        finish(0)
      }
    }

    proc.stdout?.on('data', (data) => {
      outputBuffer.push(data.toString())
      checkOutput()
    })

    proc.stderr?.on('data', (data) => {
      outputBuffer.push(data.toString())
      checkOutput()
    })

    proc.on('exit', (code) => {
      finish(code ?? 1)
    })

    // Fallback kill timer — only reached for genuine hangs (e.g. unreachable
    // URLs that never time out). Success cases resolve via the output-pattern
    // detection above; error cases resolve via the process `exit` handler
    // below. Both fire long before this timer, so a generous budget here costs
    // nothing for the common paths.
    //
    // It MUST be generous: a cold `bun run src/cli/index.ts start` does a
    // TypeScript compile on first invocation, and under 6-worker CI contention
    // that can take well over 5s. A too-tight timer kills the process before
    // it ever prints its startup banner, leaving `output` empty — which then
    // fails assertions like `expect(output).toMatch(/Sovrium v.../)` with a
    // received empty string. 30s mirrors `captureCliOutput`'s server budget.
    setTimeout(() => finish(1), 30_000)
  }).finally(() =>
    Promise.all([
      rm(lockDir, { recursive: true, force: true }).catch(() => {}),
      rm(dataDir, { recursive: true, force: true }).catch(() => {}),
    ])
  )
}

/**
 * Run directories handed to a raw `sovrium start` spawn in this file, removed
 * after each test once its servers are gone.
 */
const runDirs: string[] = []

/**
 * A private lock dir and a private `.sovrium/` tree (`SOVRIUM_DATA_DIR`) for
 * one raw `sovrium start` spawn — the isolation `specs/fixtures/cli` gives its
 * own spawns. Without the data dir the child resolves `./.sovrium` against the
 * checkout, so a database an earlier run or another spec left there fails the
 * boot migrations, and the result depends on what ran before.
 */
async function privateRunDirs(): Promise<{
  readonly SOVRIUM_LOCK_DIR: string
  readonly SOVRIUM_DATA_DIR: string
}> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-run-'))
  runDirs.push(root)
  const lockDir = join(root, 'lock')
  const dataDir = join(root, 'data')
  await Promise.all([mkdir(lockDir), mkdir(dataDir)])
  return { SOVRIUM_LOCK_DIR: lockDir, SOVRIUM_DATA_DIR: dataDir }
}

/**
 * Helper function to create a mock HTTP server for URL tests
 */
async function createMockHttpServer(
  content: string,
  contentType: string
): Promise<{ url: string; cleanup: () => Promise<void> }> {
  const http = await import('node:http')

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': contentType })
    res.end(content)
  })

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve())
  })

  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Failed to get server address')
  }

  return {
    url: `http://127.0.0.1:${address.port}/schema`,
    cleanup: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      })
    },
  }
}

/**
 * Boot banner labels a reload must NOT reprint. Every one of them is asserted
 * PRESENT on the first boot first (the positive control below), so their
 * absence during a reload is a real finding rather than a matcher that could
 * never have matched.
 *
 * Only UNCONDITIONAL labels belong here. Two are deliberately absent, both for
 * the same reason — the fixture config never makes them print, so asserting
 * their absence from a reload would be vacuous:
 *
 * - `Admin:` renders only when an admin account exists, and this fixture
 *   configures no auth.
 * - `Storage:` is config-gated (CLI-LOG-OUTPUT-016/017): `collectStoragePhases`
 *   returns `[]` unless the config can actually put a byte in storage — a
 *   bucket, an attachment field, or a file-upload form field. Both branches are
 *   gated, the `✓ Storage: <provider>` success line and the `⚠ Storage: Not
 *   configured …` warning alike. `reload-banner-app` declares none of the
 *   three, so no storage row is printed on the first boot either. Declaring a
 *   bucket here purely to restore the label would add storage surface to a
 *   watch/reload spec and duplicate coverage that
 *   `specs/cli/server-logging/startup-output-banner.spec.ts` already owns.
 *
 * `reload-banner-app v1.0.0` is the app-identity header row (CLI-LOG-OUTPUT-018).
 * It is unconditional — every config has a `name`, and an absent `version`
 * renders as the banner's `v1.0.0` default — so unlike the two above it always
 * prints on the first boot and its absence from a reload is a real finding. The
 * label stops at the version deliberately: the `(Sovrium v<engine>)` qualifier
 * would pin a version this spec has no reason to care about. Matching on the
 * app's own name is also what keeps it off the `[watch]` path lines, which name
 * the config file (`<tmp>/app.json`) and never the app.
 */
const BOOT_BANNER_LABELS = [
  'reload-banner-app v1.0.0',
  'Encryption key:',
  'Database:',
  'Mode:',
  'Server ready in',
] as const

/**
 * CLI-START-WATCH-008 — a metadata edit swaps in place and reports one line.
 *
 * GIVEN a watched config whose first boot printed the full startup banner
 * WHEN `description` — a top-level metadata key — is edited once
 * THEN the reload window carries none of the banner labels nor the
 *      `Sovrium v<semver>` header, exactly one `[watch] Server reloaded in <n>ms`
 *      summary, and NO `[server] stopped`; and across the whole run there is
 *      exactly ONE `[server] listening on` line — the boot's.
 *
 * ## Why exactly one `listening on` line
 *
 * A metadata edit is classified HOT (see the "Hot swap vs full restart" note in
 * the user story: everything outside the restart set is hot, metadata keys
 * included), so the request handler is swapped into the LIVE listener and the
 * socket never closes. There is no second boot, so there is no second `listening
 * on` to print, and the ORIGINAL line still stands, unretracted, so the server
 * stays discoverable.
 *
 * The count also guards against implementing the short banner by reusing
 * `config.silent`, which suppresses the lock file, its cleanup registration, and
 * the line `waitForServerPort` (specs/fixtures/server.ts) parses to decide a
 * server is up: it would suppress the boot line too, and the count would fall to
 * zero.
 *
 * `stopped` must be absent from the reload window as well. Between them the two
 * distinguish a hot swap from a restart that merely learned to print less.
 */
async function expectShortReloadBanner(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-reload-banner-'))
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, JSON.stringify({ name: 'reload-banner-app' }), 'utf-8')

  const child = spawn(...sovriumArgv(['start', configPath, '--watch']), {
    stdio: 'pipe',
    env: {
      ...process.env,
      PORT: '0',
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dir,
      ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
        SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
      }),
    },
  })

  try {
    const output = await new Promise<string>((resolve) => {
      const chunks: string[] = []
      let watching = false

      const handle = (data: Buffer) => {
        chunks.push(data.toString())
        const seen = chunks.join('')
        if (!watching && seen.includes('[watch] Watching')) {
          watching = true
          setTimeout(() => {
            void writeFile(
              configPath,
              JSON.stringify({ name: 'reload-banner-app', description: 'edited' }),
              'utf-8'
            )
          }, 500)
        }
        if (watching && seen.includes('[watch] Server reloaded')) {
          // Settle briefly so a banner printed just after the summary line
          // still lands in the captured output rather than being cut off.
          setTimeout(() => resolve(chunks.join('')), 1000)
        }
      }

      child.stdout?.on('data', handle)
      child.stderr?.on('data', handle)
      setTimeout(() => resolve(chunks.join('')), 40_000)
    })

    const changeIndex = output.indexOf('[watch] Config changed')
    const reloadIndex = output.indexOf('[watch] Server reloaded')
    expect(changeIndex, `no reload was triggered:\n${output}`).toBeGreaterThan(-1)
    expect(reloadIndex, `the reload never completed:\n${output}`).toBeGreaterThan(changeIndex)

    // Positive control: the FIRST boot really did print the banner, so each
    // `not.toContain` below is a matcher that has been shown to match.
    const bootWindow = output.slice(0, changeIndex)
    expect(bootWindow).toMatch(/Sovrium v\d+\.\d+\.\d+/)
    BOOT_BANNER_LABELS.forEach((label) => expect(bootWindow).toContain(label))

    // THEN: the reload window is quiet — one summary line, no banner.
    const reloadWindow = output.slice(changeIndex, reloadIndex)
    expect(reloadWindow, `the reload reprinted the version header:\n${reloadWindow}`).not.toMatch(
      /Sovrium v\d+\.\d+\.\d+/
    )
    BOOT_BANNER_LABELS.forEach((label) =>
      expect(reloadWindow, `the reload reprinted "${label}":\n${reloadWindow}`).not.toContain(label)
    )

    // …and it never tore the listener down. A metadata edit is a hot key, so
    // the socket must stay open — this is what separates a hot swap from a
    // restart that merely learned to print less.
    expect(
      reloadWindow,
      `the reload stopped the server instead of swapping it in place:\n${reloadWindow}`
    ).not.toContain('[server] stopped')

    // `formatDuration` emits `247ms` OR `1.2s` — both, because a cold reload on a
    // loaded runner legitimately crosses a second and this assertion counts
    // summaries rather than judging their speed. The one shape deliberately NOT
    // matched is `<n> ms` with a space: that is a raw `${durationMs} ms`
    // interpolation bypassing `formatDuration`, which the journal grammar
    // (`CLI-LOG-JOURNAL-004`) refuses.
    const summaries = output.match(/\[watch] Server reloaded in [\d.]+m?s/g) ?? []
    expect(
      summaries,
      `expected exactly one "[watch] Server reloaded in <n>ms" summary, saw ${summaries.length}:\n${output}`
    ).toHaveLength(1)

    // …and the structured lifecycle line is the BOOT's, still standing and never
    // retracted. Exactly one, because nothing rebound: a second line would mean a
    // restart, and zero would mean the reload had been silenced with
    // `config.silent` — which this clause guards against.
    const listening = output.match(/\[server] listening on /g) ?? []
    expect(
      listening,
      `expected exactly one "[server] listening on" line (the boot's — a hot swap rebinds nothing), saw ${listening.length}:\n${output}`
    ).toHaveLength(1)
  } finally {
    child.kill()
    await Promise.all([
      rm(dir, { recursive: true, force: true }),
      rm(lockDir, { recursive: true, force: true }),
    ]).catch(() => {})
  }
}

/**
 * A config that decodes cleanly against `AppSchema` and then fails to compile
 * to CSS.
 *
 * `theme.animations.<name>.keyframes` is typed `Record<String, Unknown>` — the
 * step keys and their property bags are opaque to the schema, and
 * `generateKeyframes` interpolates them into the stylesheet verbatim
 * (`  ${step} { ${prop}: ${value}; }`). A property name carrying a `}` closes
 * the rule early and leaves the sheet unbalanced, so PostCSS refuses the whole
 * document with `Unclosed block`.
 *
 * This is the only class of reload failure that matters for the criterion below:
 * the config layer cannot pre-flight it. `reloadServer` decodes the new config
 * BEFORE touching the old server, which is what makes CLI-START-WATCH-005 true —
 * but CSS compilation touches the filesystem and runs inside `start()`.
 *
 * ENGINE-SENSITIVE, deliberately. The failure exists on the native PostCSS
 * pipeline only; the native-free engine (a compiled binary, or
 * `SOVRIUM_FORCE_NATIVE_FREE_CSS=1`) catches a bad stylesheet and serves
 * minimal fallback styles instead of failing. The spec therefore forces the
 * native path by clearing `SOVRIUM_CSS_FILE` — which the E2E harness otherwise
 * sets to a prebuilt stylesheet, skipping compilation altogether. That is not a
 * contrivance: `--watch` is a from-source developer path and always compiles.
 */
const CSS_BREAKING_DESIGN = {
  motion: { animations: { broken: { keyframes: { '0%': { 'opacity: 1; } @media (': 'x' } } } } },
} as const

/**
 * CLI-START-WATCH-009 — a reload whose stylesheet cannot compile must not lose the
 * port.
 *
 * GIVEN a watched config serving `CSSFAIL_BEFORE` on a bound port
 * WHEN the config is edited to a form that decodes but whose stylesheet cannot
 *      compile
 * THEN the watcher notices the change, and the server is still answering on the
 *      same port afterwards.
 *
 * CLI-START-WATCH-005 pins the same promise for a REFUSED CONFIG: the decode is a
 * pre-flight, so a typo never costs the operator their port. This criterion covers
 * the half that pre-flighting cannot reach. A reload that stopped the listener
 * first and compiled CSS second would unbind the port on a stylesheet error, and a
 * message saying the previous server is still serving would then be false. A
 * reload that never stops the listener cannot produce that state at all.
 *
 * The assertion is deliberately about the PORT and not about the log. Whether a
 * hot-swapping implementation reports this save as a failure at all depends on
 * whether it compiles CSS at swap time — a design choice this spec has no
 * business dictating. What it may dictate is that the developer's server, and
 * the browser tab pointed at it, survive.
 */
/** The watched config: one page, optionally carrying the CSS-breaking design. */
const cssFailureApp = (text: string, breakCss: boolean): string =>
  JSON.stringify({
    name: 'css-failure-app',
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: text }] }],
    ...(breakCss ? { design: CSS_BREAKING_DESIGN } : {}),
  })

async function expectCssFailureKeepsServerServing(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-css-failure-'))
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, cssFailureApp('CSSFAIL_BEFORE', false), 'utf-8')

  const child = spawn(...sovriumArgv(['start', configPath, '--watch']), {
    stdio: 'pipe',
    env: {
      ...process.env,
      PORT: '0',
      SOVRIUM_BIND_HOST: TEST_SERVER_BIND_HOST,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      // Force real compilation — see CSS_BREAKING_THEME. An empty string is
      // falsy, so this SKIPS the precompiled fast path rather than selecting a
      // file, and it must override the harness's TEST_PRECOMPILED_CSS_PATH.
      SOVRIUM_CSS_FILE: '',
    },
  })

  const chunks: string[] = []
  const handle = (data: Buffer) => {
    chunks.push(data.toString())
  }
  child.stdout?.on('data', handle)
  child.stderr?.on('data', handle)

  const waitForText = async (needle: string, budgetMs: number): Promise<boolean> => {
    const deadline = Date.now() + budgetMs
    while (Date.now() < deadline) {
      if (chunks.join('').includes(needle)) return true
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return false
  }

  try {
    expect(
      await waitForText('[watch] Watching', 120_000),
      `the watcher never became ready:\n${chunks.join('')}`
    ).toBe(true)

    const port = chunks.join('').match(/\[server] listening on http:\/\/[^:]+:(\d+)/)?.[1]
    expect(port, `no bound port in the startup output:\n${chunks.join('')}`).toBeDefined()
    const url = `http://${TEST_SERVER_BIND_HOST}:${port}`

    // Positive control: the server is genuinely up and serving the OLD config,
    // so a refused connection later is caused by the edit.
    const before = await fetch(url)
    expect(before.status).toBe(200)
    expect(await before.text()).toContain('CSSFAIL_BEFORE')

    // WHEN: the stylesheet is broken by an otherwise-valid config.
    await writeFile(configPath, cssFailureApp('CSSFAIL_AFTER', true), 'utf-8')

    // The watcher must at least SEE the save — without this, a run in which the
    // file change went unnoticed would satisfy every assertion below by never
    // having attempted anything.
    expect(
      await waitForText('[watch] Config changed', 60_000),
      `the watcher never noticed the edit:\n${chunks.join('')}`
    ).toBe(true)

    // Let the reload attempt finish, however it finishes.
    await new Promise((resolve) => setTimeout(resolve, 8000))

    // THEN: the port is still bound and still answering.
    const after = await fetch(url).catch(() => undefined)
    expect(
      after?.status,
      `the server stopped answering on ${url} after a config whose CSS failed to compile — ` +
        `the reload tore the listener down and never rebound it:\n${chunks.join('')}`
    ).toBe(200)
  } finally {
    child.kill()
    await Promise.all([
      rm(dir, { recursive: true, force: true }),
      rm(lockDir, { recursive: true, force: true }),
      rm(dataDir, { recursive: true, force: true }),
    ]).catch(() => {})
  }
}

/**
 * ============================================================================
 * "Reload never lies, never stays down" (CLI-START-WATCH-010/011/012)
 * ============================================================================
 *
 * CLI-START-WATCH-009 above covers one post-stop failure class (CSS). These three
 * cover the rest of the promise, and all three turn on the same seam: `restartServer`
 * (`src/cli/commands/reload-restart.ts`) STOPS the running server and then builds the
 * new one, so what can fail between those two moments must be asked before, or undone
 * after, and the printed line must say which.
 */

/** How many times `needle` occurs in `haystack`. */
const occurrences = (haystack: string, needle: string): number => haystack.split(needle).length - 1

/**
 * The port a `sovrium start` banner says it bound, or `null` before one is
 * printed.
 *
 * A watched server boots on `PORT=0` and reads its port back from this line.
 * Reserving a "free" port up front — bind 0, read it, close, hand the number to
 * a CLI that binds later — is a time-of-check/time-of-use race: under a loaded
 * sweep another worker takes the port in the gap, and since a `PORT` set on
 * purpose refuses a busy port, the boot dies with "Port N is in use; refusing
 * to start". `PORT=0` cannot lose that race, and "the port survived" keeps its
 * meaning: every restart re-binds the port the previous listener HELD, never
 * the requested 0 (`restartServer` in `src/cli/commands/reload-restart.ts`), so a URL
 * captured at boot goes dead only if a reload drifted.
 */
function boundPortIn(text: string): string | null {
  return text.match(/http:\/\/[^:\s]+:(\d+)/)?.[1] ?? null
}

/**
 * A `--watch` CLI process under test: its bound URL, everything it has printed
 * so far, and the two waits a reload assertion needs.
 *
 * `expectCssFailureKeepsServerServing` above holds an inline version of this:
 * it needs `SOVRIUM_CSS_FILE=''` and a real native compile.
 */
interface WatchedCli {
  readonly url: string
  /** Everything the process has written to stdout and stderr so far. */
  readonly output: () => string
  /** True once `needle` has been printed at least `count` times, false at the deadline. */
  readonly waitForCount: (needle: string, count: number, budgetMs: number) => Promise<boolean>
  /** True once `needle` has been printed at least once, false at the deadline. */
  readonly waitForText: (needle: string, budgetMs: number) => Promise<boolean>
  /**
   * Where `status.json` is published. Exposed for CLI-START-WATCH-013, which has
   * to read the machine-readable verdict: the printed sentence cannot distinguish
   * "refused before the stop" from "stopped, failed, rolled back".
   */
  readonly lockDir: string
  /**
   * The instance's data dir — where the SQLite database lives. Exposed for
   * CLI-START-WATCH-013, which makes that file unopenable on purpose.
   */
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}

/**
 * Spawn `sovrium start <config> --watch` on `PORT=0` and resolve once the
 * watcher is ready, with the URL of the port the banner announced. Returns while the process is still streaming: the
 * caller owns the timing of every edit and decides when the output is complete.
 */
async function bootWatchedCli(
  configPath: string,
  extraEnv: Record<string, string> = {}
): Promise<WatchedCli> {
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

  const output = () => chunks.join('')

  const waitForCount = async (
    needle: string,
    count: number,
    budgetMs: number
  ): Promise<boolean> => {
    const deadline = Date.now() + budgetMs
    while (Date.now() < deadline) {
      if (occurrences(output(), needle) >= count) return true
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return false
  }
  const waitForText = (needle: string, budgetMs: number): Promise<boolean> =>
    waitForCount(needle, 1, budgetMs)

  const cleanup = async (): Promise<void> => {
    child.kill()
    await Promise.all([
      rm(lockDir, { recursive: true, force: true }),
      rm(dataDir, { recursive: true, force: true }),
    ]).catch(() => {})
  }

  try {
    const ready = await waitForText('[watch] Watching', 120_000)
    if (!ready) throw new Error(`the watcher never became ready:\n${output()}`)
    const port = boundPortIn(output())
    if (port === null) throw new Error(`the watcher never announced its port:\n${output()}`)
    return {
      url: `http://${TEST_SERVER_BIND_HOST}:${port}`,
      output,
      waitForCount,
      waitForText,
      lockDir,
      dataDir,
      cleanup,
    }
  } catch (error) {
    await cleanup()
    throw error
  }
}

/** Fetch `url`, returning the status, body and config hash — `undefined` if refused. */
async function probe(
  url: string
): Promise<{ status: number; body: string; configHash: string | null } | undefined> {
  const response = await fetch(url).catch(() => undefined)
  if (!response) return undefined
  return {
    status: response.status,
    body: await response.text(),
    configHash: response.headers.get('x-sovrium-config'),
  }
}

/**
 * The watched config for CLI-START-WATCH-010: one page, and one table whose
 * column list is the parameter. Dropping a name from `fields` while a record
 * holds a value in that column is what the migration refuses.
 */
const tableRefusalApp = (text: string, fields: ReadonlyArray<string>): string =>
  JSON.stringify({
    name: 'restart-refusal-app',
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: text }] }],
    tables: [
      {
        name: 'contacts',
        fields: fields.map((name) => ({ name, type: 'single-line-text' })),
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  })

/**
 * CLI-START-WATCH-010 — a RESTART-class reload the migration refuses must not
 * lose the port, and must not be reported as a teardown that never happened.
 *
 * GIVEN a watched config whose `contacts` table has been migrated to `name`,
 *       `phone` and `note`, serving `DROP_MID` on the port it bound, with one
 *       contact whose `note` holds a value
 * WHEN that field is removed from the table with no `allowDestructive: true` —
 *      a `tables` change, so the expensive path, and one the migration refuses
 *      because a record holds a value in the column (a column no record fills
 *      drops without asking, as an empty removed table does)
 * THEN the listener is never torn down for that save (`[server] stopped` is
 *      still the ONE printed by the legitimate restart before it), the port
 *      answers 200 with the previous configuration, `X-Sovrium-Config` still
 *      carries the previous hash, and the refusal is reported with the word the
 *      operator has to type to proceed.
 *
 * ## Why this is the twin of CLI-START-WATCH-009, not a duplicate of it
 *
 * WATCH-009 breaks CSS, which is compiled inside `start()`. This one breaks the
 * MIGRATION, which also runs inside `start()` — `runMigrations` at
 * `application/use-cases/server/start-server.ts:271`, reached from the boot
 * sequence well after `restartServer` has called `currentServer.stop()`. They
 * are separate criteria because the answer is different: CSS has no
 * side-effect-free question to ask in advance, whereas a migration refusal is
 * decidable read-only against the live database before anything is stopped
 * (`planConfigTableChanges`,
 * `infrastructure/database/schema/schema-dry-run.ts`). A `tables` save can
 * never be hot-swapped, so WATCH-009's answer does not reach this half.
 *
 * ## The first, legitimate restart is load-bearing
 *
 * It exists so that `[server] stopped` is a matcher that has been SHOWN to
 * match in this very run. Without it the closing "still exactly one" assertion
 * would be indistinguishable from a string that never appears, which proves
 * nothing. It also creates the column the second save drops, so the refusal is
 * provoked by the config and one note written through the records API rather
 * than by a fixture.
 *
 * ## What each assertion closes
 *
 * - the PORT: the operator's browser tab, and the whole point.
 * - `X-Sovrium-Config`: that the server is serving the LAST-GOOD config rather
 *   than some half-applied hybrid. A port that answers is not enough — an
 *   implementation that stopped, failed, and rebooted the NEW config anyway
 *   would answer too.
 * - `[server] stopped`: that the listener was never touched. This is what
 *   separates a pre-flight from a rollback, and it is the clause that makes
 *   the printed message true rather than merely present.
 * - `allowDestructive`: a pre-flight that refuses without saying what to type
 *   has moved the outage into the operator's afternoon instead of removing it.
 *   A pre-flight that kept the port but lost the refusal's wording would pass
 *   the port assertions and fail this one.
 */
async function expectRefusedMigrationKeepsServerServing(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-restart-refusal-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, tableRefusalApp('DROP_BEFORE', ['name', 'phone']), 'utf-8')

  try {
    const cli = await bootWatchedCli(configPath)
    try {
      // Positive control: the server is genuinely up and serving the first config.
      const boot = await probe(cli.url)
      expect(boot?.status, `the booted server did not answer:\n${cli.output()}`).toBe(200)
      expect(boot?.body).toContain('DROP_BEFORE')

      // A legitimate restart-class save FIRST — see the header note.
      await writeFile(configPath, tableRefusalApp('DROP_MID', ['name', 'phone', 'note']), 'utf-8')
      expect(
        await cli.waitForText('[watch] Server reloaded', 120_000),
        `the first (legitimate) restart never completed:\n${cli.output()}`
      ).toBe(true)

      const mid = await probe(cli.url)
      expect(
        mid?.status,
        `the server did not answer after a legitimate restart:\n${cli.output()}`
      ).toBe(200)
      expect(mid?.body).toContain('DROP_MID')
      expect(
        mid?.configHash,
        `no X-Sovrium-Config after the first restart — the header the last two assertions ` +
          `compare would be null on both sides and prove nothing:\n${cli.output()}`
      ).toBeTruthy()
      expect(
        occurrences(cli.output(), '[server] stopped'),
        `expected exactly one teardown so far (the legitimate restart's):\n${cli.output()}`
      ).toBe(1)

      // AND: a contact's note holds a value, so dropping the column would lose it.
      const noted = await fetch(`${cli.url}/api/tables/contacts/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields: { name: 'Ada Lovelace', phone: '+44 20 7946 0001', note: 'Call back Tuesday' },
        }),
      })
      expect(noted.status, `the contact with a note was not created:\n${cli.output()}`).toBe(201)

      // WHEN: the filled column is dropped with no `allowDestructive`.
      await writeFile(configPath, tableRefusalApp('DROP_AFTER', ['name', 'phone']), 'utf-8')
      expect(
        await cli.waitForCount('[watch] Config changed', 2, 60_000),
        `the watcher never noticed the destructive edit:\n${cli.output()}`
      ).toBe(true)
      expect(
        await cli.waitForText('allowDestructive', 180_000),
        `the reload never reported the destructive-drop refusal, so the operator was never ` +
          `told which property makes it proceed:\n${cli.output()}`
      ).toBe(true)

      // THEN: nothing was stopped, and the previous configuration is still served.
      const after = await probe(cli.url)
      expect(
        after?.status,
        `the server stopped answering on ${cli.url} after a table change the migration ` +
          `refused — the reload tore the listener down before it asked whether the ` +
          `migration was even possible:\n${cli.output()}`
      ).toBe(200)
      expect(after?.body).toContain('DROP_MID')
      expect(
        after?.configHash,
        `the server is answering, but no longer identifies itself as the last-good ` +
          `configuration:\n${cli.output()}`
      ).toBe(mid?.configHash)
      expect(
        occurrences(cli.output(), '[server] stopped'),
        `the refused save tore the listener down before finding out it was refused:\n${cli.output()}`
      ).toBe(1)
      expect(
        cli.output(),
        `the reload did not report the outcome it actually produced:\n${cli.output()}`
      ).toContain('the previous server is still serving')
    } finally {
      await cli.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The watched config for CLI-START-WATCH-011: valid, or refused by `AppSchema`. */
const revertApp = (text: string): string =>
  JSON.stringify({
    name: 'revert-recovery-app',
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: text }] }],
  })

const revertBrokenApp = (): string =>
  JSON.stringify({
    name: 'revert-recovery-app',
    pages: [
      {
        name: 'home',
        path: '/',
        components: [{ type: 'no-such-component-type', content: 'REVERT_BROKEN' }],
      },
    ],
  })

/**
 * CLI-START-WATCH-011 — undoing a bad save must reload.
 *
 * GIVEN a watched config serving `REVERT_BEFORE`, saved once into a form
 *       `AppSchema` refuses, so the reload failed and was reported
 * WHEN the file is restored to the EXACT bytes it had before that save — what
 *      Cmd-Z, `git checkout --` and an AI agent's rollback all produce
 * THEN the watcher announces a second change and completes a reload.
 *
 * ## Why an undo is not an unchanged save
 *
 * `start.ts` fingerprints the whole config graph and skips a save whose
 * fingerprint equals that of the last SUCCESSFUL reload. That is right for a
 * format-on-save that rewrote identical bytes, and wrong after a failure: the
 * undo restores the last-good bytes, so its fingerprint IS that one, and
 * skipping it would leave the operator with nothing at all — not a reload, not
 * an error, not a line — after the natural first move.
 *
 * ## Why the assertion is on the log and not on the served HTML
 *
 * A refused config never reached the server, so the page still says
 * `REVERT_BEFORE` both before and after the undo — the content cannot tell a
 * reload from a skip. The count of `[watch] Config changed` can: it is 1 after
 * the bad save (the positive control, printed by the catch in `start.ts`) and
 * must become 2. `[watch] Server reloaded` goes further: the only save that
 * got as far as reloading before the undo was the refused one, so the line can
 * only come from the undo.
 *
 * A decode refusal is used rather than a post-stop failure on purpose: it
 * isolates the fingerprint question from the port question, which
 * CLI-START-WATCH-010 and -012 own.
 */
async function expectRevertAfterFailedReloadToReload(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-revert-recovery-'))
  const configPath = join(dir, 'app.json')
  const lastGood = revertApp('REVERT_BEFORE')
  await writeFile(configPath, lastGood, 'utf-8')

  try {
    const cli = await bootWatchedCli(configPath)
    try {
      // Positive control: the server is up and serving the last-good config.
      const boot = await probe(cli.url)
      expect(boot?.status, `the booted server did not answer:\n${cli.output()}`).toBe(200)
      expect(boot?.body).toContain('REVERT_BEFORE')

      // A save `AppSchema` refuses. The server keeps serving (CLI-START-WATCH-005),
      // asserted here only as the control that makes the failure real.
      await writeFile(configPath, revertBrokenApp(), 'utf-8')
      expect(
        await cli.waitForText('Sovrium refused this configuration', 120_000),
        `the refused save was never reported:\n${cli.output()}`
      ).toBe(true)
      expect(
        occurrences(cli.output(), '[watch] Config changed'),
        `expected exactly one announced change so far (the refused save's) — without it the ` +
          `"a second one appeared" assertion below could never have matched:\n${cli.output()}`
      ).toBe(1)

      // WHEN: the file is restored to the exact bytes it had before.
      await writeFile(configPath, lastGood, 'utf-8')

      // THEN: the undo is a save like any other.
      expect(
        await cli.waitForCount('[watch] Config changed', 2, 60_000),
        `restoring the previous bytes was silently skipped as a no-op rewrite, so after a ` +
          `failed reload the one move an operator makes first does nothing:\n${cli.output()}`
      ).toBe(true)
      expect(
        await cli.waitForText('[watch] Server reloaded', 120_000),
        `the watcher announced the undo but never completed a reload for it:\n${cli.output()}`
      ).toBe(true)

      const after = await probe(cli.url)
      expect(after?.status, `the server did not answer after the undo:\n${cli.output()}`).toBe(200)
      expect(after?.body).toContain('REVERT_BEFORE')
    } finally {
      await cli.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The watched config for CLI-START-WATCH-012. `env` is a restart key, and a
 * required variable with no default and nothing in the environment fails the
 * boot at `validateRequiredEnvVars` — inside `start()`, so after the stop.
 */
const envGateApp = (text: string, requireMissingVar: boolean): string =>
  JSON.stringify({
    name: 'env-gate-app',
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: text }] }],
    ...(requireMissingVar ? { env: [{ key: 'SOVRIUM_E0_ABSENT_PROBE', required: true }] } : {}),
  })

/**
 * CLI-START-WATCH-012 — when a reload fails after the stop, the port comes
 * back and the message says what actually happened.
 *
 * GIVEN a watched config serving `ENVGATE_BEFORE` on the port it bound, declaring no
 *       `env` requirements
 * WHEN the config declares `SOVRIUM_E0_ABSENT_PROBE` required — an `env`
 *      change, so the expensive path — and that variable is not set
 * THEN the port answers 200 with the previous configuration, and the reported
 *      outcome agrees with what happened to the listener: it may claim the
 *      previous server is still serving ONLY if nothing was stopped, and must
 *      otherwise say the previous configuration was restored.
 *
 * ## Why this failure and not another
 *
 * It is the cheapest boot-phase refusal that the pre-flight does not have to catch.
 * `validateRequiredEnvVars`
 * (`application/use-cases/config/validate-required-env-vars.ts`) runs at
 * `start-server.ts:536` — before the listener binds, after `restartServer` has
 * already stopped the old one — and it needs no database, no network and no
 * stylesheet, so the criterion measures the reload's failure handling rather than
 * the cost of the thing that failed.
 *
 * ## The assertion is deliberately not "it must roll back"
 *
 * Whether an implementation answers this by ADDING env validation to the pre-flight
 * (nothing is ever stopped) or by REBOOTING the retained last-good app after the
 * failed start is an implementation choice, and both leave the operator with a
 * working port. What is not a choice is that the printed line agrees with the
 * outcome: `the previous server is still serving` printed over a dead port would
 * send the operator looking for the fault in their browser.
 *
 * The `is DOWN` clause is there so that an implementation which recovers the port
 * and still shouts an outage cannot pass: "down" is reserved for the case where the
 * rollback itself failed.
 */
async function expectPostStopFailureToRecoverAndSaySo(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-env-gate-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, envGateApp('ENVGATE_BEFORE', false), 'utf-8')

  try {
    const cli = await bootWatchedCli(configPath)
    try {
      // Positive control: up, serving, and nothing has been torn down yet.
      const boot = await probe(cli.url)
      expect(boot?.status, `the booted server did not answer:\n${cli.output()}`).toBe(200)
      expect(boot?.body).toContain('ENVGATE_BEFORE')
      expect(occurrences(cli.output(), '[server] stopped')).toBe(0)

      // Everything printed from here on belongs to the failing save.
      const before = cli.output().length

      // WHEN: the config starts requiring a variable nothing sets.
      await writeFile(configPath, envGateApp('ENVGATE_AFTER', true), 'utf-8')
      expect(
        await cli.waitForText('[watch] Config changed (env)', 60_000),
        `the watcher never classified the save as an env-forced restart:\n${cli.output()}`
      ).toBe(true)
      expect(
        await cli.waitForText('SOVRIUM_E0_ABSENT_PROBE', 120_000),
        `the boot refusal was never reported:\n${cli.output()}`
      ).toBe(true)

      // THEN: the port is back, serving the configuration that still works.
      const after = await probe(cli.url)
      expect(
        after?.status,
        `the server stopped answering on ${cli.url} after a reload that failed once the ` +
          `listener was already down, and nothing brought the last-good app back:\n${cli.output()}`
      ).toBe(200)
      expect(after?.body).toContain('ENVGATE_BEFORE')

      // …and the reported outcome is TRUE of that.
      const tail = cli.output().slice(before)
      const claimsKept = tail.includes('the previous server is still serving')
      const claimsRolledBack = tail.includes('the previous configuration was restored')
      const stoppedAfterEdit = occurrences(tail, '[server] stopped') > 0
      expect(
        claimsKept || claimsRolledBack,
        `the failed reload reported neither of the two truthful outcomes:\n${tail}`
      ).toBe(true)
      expect(
        claimsKept && stoppedAfterEdit,
        `the watcher claimed the previous server was still serving, having stopped it:\n${tail}`
      ).toBe(false)
      expect(
        tail,
        `the reload recovered the port and still reported an outage:\n${tail}`
      ).not.toContain('the server is DOWN')
    } finally {
      await cli.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The watched config for CLI-START-WATCH-013, before the restart-class save. */
const preflightApp = (text: string): string =>
  JSON.stringify({
    name: 'preflight-db-app',
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: text }] }],
  })

/**
 * The same config plus a table — `tables` is a restart key, so this save is the
 * one that runs the migration pre-flight.
 */
const preflightAppWithTable = (text: string): string =>
  JSON.stringify({
    name: 'preflight-db-app',
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: text }] }],
    tables: [
      {
        id: 1,
        name: 'leads',
        fields: [{ id: 1, name: 'email', type: 'single-line-text' }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  })

/** The status document, read defensively — its shape is what is asserted. */
interface WatchStatusDocument {
  readonly state?: unknown
  readonly lastReload?: {
    readonly outcome?: unknown
    readonly phase?: unknown
    readonly findings?: readonly Readonly<Record<string, unknown>>[]
  }
}

/** Poll `status.json` until `predicate` holds, returning the last document read. */
async function readWatchStatusUntil(
  lockDir: string,
  predicate: (status: WatchStatusDocument) => boolean,
  budgetMs: number
): Promise<WatchStatusDocument | undefined> {
  const deadline = Date.now() + budgetMs
  let last: WatchStatusDocument | undefined
  while (Date.now() < deadline) {
    const status = await readFile(join(lockDir, 'status.json'), 'utf-8')
      .then((raw) => JSON.parse(raw) as WatchStatusDocument)
      .catch(() => undefined)
    if (status !== undefined) {
      last = status
      if (predicate(status)) return status
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return last
}

/**
 * CLI-START-WATCH-013 — a pre-flight that cannot ask the database refuses; it
 * does not wave the reload through.
 *
 * GIVEN a watched config serving `PREFLIGHT_BEFORE`, whose SQLite database has
 *       been made unopenable to any NEW handle (the file replaced by a directory,
 *       while the running server keeps the handle it already holds)
 * WHEN a save adds a table — a restart key, so the migration pre-flight runs
 * THEN the reload is refused BEFORE the stop: nothing is torn down, the port
 *      still serves the previous configuration, and `status.json` reads
 *      `phase: "preflight"` with `outcome: "kept"` and a finding naming the
 *      database failure.
 *
 * ## What an unanswered question must not become
 *
 * An unreachable database must not produce an EMPTY refusal list from
 * `planDatabaseRefusals` (`app-prelude.ts`): that is indistinguishable from "nothing
 * stands in the way". The pre-flight would pass, `restartServer` would stop the
 * listener, the boot would fail on the same database, the rollback would fail on it
 * too, and the server would be DOWN. The pre-flight exists precisely to keep this
 * failure on the safe side of the stop.
 *
 * ## Why "refuse" rather than "proceed and warn"
 *
 * Letting the boot reach its own verdict a moment later would rest on the rollback
 * being a net, and here the net is made of the same material as the fall: whatever
 * stopped the pre-flight reading the database will stop the last-good app booting
 * against it.
 *
 * Refusing is strictly better on both branches. If the obstruction is transient
 * the operator still has a serving port and saves again; if it is not, they have
 * a message naming the cause instead of a dead socket. Nothing is lost, because a
 * pre-flight that cannot read the schema was never going to make the migration
 * succeed.
 *
 * ## Why the database is sabotaged this way
 *
 * `planConfigTableChanges` opens its OWN read-only handle
 * (`new BunSqlite(path, { create: false, readonly: true })`), so it is not served
 * by the memoised connection the running server holds. Replacing the file with a
 * directory makes every new `open` fail while leaving the live server's existing
 * handle — and therefore the port — completely healthy. That is what makes "the
 * port still answers" a meaningful assertion rather than an accident, and it
 * needs no `chmod`, so it behaves identically as root in a container.
 *
 * ## Why `[server] stopped` is the primary assertion
 *
 * It is the one observation that cannot be satisfied by a different fix. A
 * pre-flight that reported the uncertainty and then stopped the server anyway
 * would still produce a `preflight` phase and a live port after a rollback; only
 * the absence of a teardown proves the refusal landed on the correct side of it.
 */
async function expectPreflightToRefuseWhenTheDatabaseCannotAnswer(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-preflight-db-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, preflightApp('PREFLIGHT_BEFORE'), 'utf-8')

  try {
    const cli = await bootWatchedCli(configPath)
    try {
      // Positive control: up, serving, nothing torn down yet.
      const boot = await probe(cli.url)
      expect(boot?.status, `the booted server did not answer:\n${cli.output()}`).toBe(200)
      expect(boot?.body).toContain('PREFLIGHT_BEFORE')
      expect(occurrences(cli.output(), '[server] stopped')).toBe(0)

      // Control: the database the pre-flight will try to read really exists, so
      // the sabotage below removes something rather than describing something
      // that was never there.
      const databasePath = join(cli.dataDir, 'database.db')
      expect(
        await readFile(databasePath).then(
          () => true,
          () => false
        ),
        `no database at ${databasePath} — the boot never created one, so making it unopenable ` +
          `proves nothing about the pre-flight`
      ).toBe(true)

      // Make every NEW open fail, leaving the live server's handle intact.
      await rm(databasePath, { force: true })
      await rm(`${databasePath}-wal`, { force: true })
      await rm(`${databasePath}-shm`, { force: true })
      await mkdir(databasePath, { recursive: true })

      const before = cli.output().length

      // WHEN: a restart-class save asks the pre-flight a question it cannot answer
      await writeFile(configPath, preflightAppWithTable('PREFLIGHT_AFTER'), 'utf-8')
      expect(
        await cli.waitForText('full restart', 60_000),
        `the save was not classified as a restart, so the migration pre-flight never ran and ` +
          `this run says nothing about it:\n${cli.output()}`
      ).toBe(true)

      const status = await readWatchStatusUntil(
        cli.lockDir,
        (document) => document.lastReload?.phase !== undefined,
        60_000
      )
      const tail = cli.output().slice(before)

      // THEN: nothing was torn down. The assertion that cannot be satisfied by
      // any other fix — see the note above.
      expect(
        occurrences(tail, '[server] stopped'),
        `the reload stopped the listener on the strength of a pre-flight that could not read the ` +
          `database, and the boot then failed on the same database with no rollback available. ` +
          `This is the outage the pre-flight exists to prevent:\n${tail}`
      ).toBe(0)

      // AND: the port still serves the configuration that works.
      const after = await probe(cli.url)
      expect(
        after?.status,
        `nothing answers on ${cli.url} after a refused pre-flight:\n${tail}`
      ).toBe(200)
      expect(after?.body).toContain('PREFLIGHT_BEFORE')

      // AND: the verdict is published as pre-flight uncertainty, not as a boot
      // failure. `phase` is the field a supervisor branches on, and the two
      // values call for different actions: fix the config, or fix the database.
      expect(
        status?.lastReload?.phase,
        `the refusal was published with phase ${JSON.stringify(status?.lastReload?.phase)} rather ` +
          `than "preflight", so a supervisor is told the config is at fault when the database ` +
          `is:\n${JSON.stringify(status)}`
      ).toBe('preflight')
      expect(
        status?.lastReload?.outcome,
        `the refusal was not published as \`kept\`, so a reader cannot tell "your save was ` +
          `refused and nothing was lost" from "your save was refused and the server is down"`
      ).toBe('kept')
      expect(status?.state).toBe('rejected')

      // AND: the swallowed cause is reported rather than discarded. A refusal that
      // says only "the pre-flight could not run" leaves the operator with nothing to
      // fix.
      const findings = status?.lastReload?.findings ?? []
      expect(
        findings.length,
        `the pre-flight published no findings, so the cause it could not get an answer for was ` +
          `swallowed exactly as \`.catch(() => [])\` swallows it:\n${JSON.stringify(status)}`
      ).toBeGreaterThan(0)
      expect(
        findings.map((finding) => String(finding.message ?? '')).join('\n'),
        `no published finding names the database, so the operator is told a reload was refused ` +
          `and not that their database could not be opened:\n${JSON.stringify(findings)}`
      ).toMatch(/database|sqlite/i)
    } finally {
      await cli.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// ─── Pre-compiled stylesheet staleness (CLI-START-PRODUCTION-001, -008..-014) ─

/**
 * The first line `sovrium build` writes into a pre-compiled stylesheet: `/*!
 * sovrium-css <hash> *\/`, where the hash covers the engine version, its
 * default stylesheet and the app's design. A server that finds the file reads
 * that line before anything else: a match means the file was built by THIS
 * engine for THIS config and is served byte for byte; anything else — no such
 * line, or a hash this engine does not compute — means the file is stale, and
 * the server ignores it with one warning, compiles the stylesheet itself, and
 * leaves the file on disk untouched. A file left over from an earlier engine
 * or an earlier design is therefore never served after an upgrade.
 *
 * The hash's charset is deliberately NOT pinned here (`[^\s*]+`): the line's
 * SHAPE is the contract, the digest's spelling is the implementation's.
 */
const PRECOMPILED_STAMP_LINE = /^\/\*! sovrium-css [^\s*]+ \*\//

/**
 * The stable middle of the stale-file warning. The full line also names the
 * file's path (asserted separately, since the path is per-test) and ends with
 * the remedy, "Re-run `sovrium build`".
 */
const STALE_PRECOMPILED_WARNING = 'was built by a different engine or config; compiling afresh'

/** The CSS phase of the startup report, when a stale file was set aside. */
const STALE_PRECOMPILED_REPORT = 'stale pre-compiled file ignored'

/** The startup report's label when the file WAS accepted (PRODUCTION-004). */
const CSS_LOADED_FROM_FILE = 'CSS loaded from file'

/** The warning production prints when there is no file at all (PRODUCTION-002). */
const PRECOMPILED_FILE_MISSING = 'Pre-compiled CSS not found'

/**
 * The console's sign-in page — the one console surface reachable with no
 * session, so a spec can read which stylesheet the console links.
 */
const CONSOLE_LOGIN_PATH = '/_admin/login'

/**
 * The attribute the console's scoped design-system layer is bound to. Only a
 * console stylesheet carries selectors on it; the operator's compile — and so
 * the file `sovrium build` writes — never does. Its presence is what proves a
 * console stylesheet was compiled for the console rather than lifted from the
 * operator's file.
 */
const CONSOLE_SCOPE_MARKER = 'data-design-app-scope'

const countOccurrences = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1

/**
 * A page-only app with no `design`, no scoped design system and no authored
 * class beyond the builtin set. A generic pre-compiled stylesheet is served
 * only to an app whose stamp equals `precompiledStampOf(app)`, so for this
 * shape the only thing standing between the file and the wire is its stamp.
 */
const undesignedApp = (name: string) => ({
  name,
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en', title: 'Home', description: 'Home' },
      components: [],
    },
  ],
})

/**
 * Run `sovrium build` for `app` with `SOVRIUM_CSS_FILE` pointing into `dir`,
 * the way `building-static.spec.ts` builds its pre-compiled file, and return the
 * file's path and content. Fails loudly on a non-zero exit so a later "the
 * stamp line is missing" cannot be a build that never ran.
 */
async function buildPrecompiledStylesheet(
  app: Record<string, unknown>,
  dir: string
): Promise<{ readonly cssPath: string; readonly css: string }> {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const cssPath = join(dir, 'built.css')
    const { stdout, stderr, exitCode } = await captureCliCommand('build', [configPath], {
      env: {
        SOVRIUM_OUTPUT_DIR: join(dir, 'dist'),
        SOVRIUM_DATA_DIR: join(dir, '.sovrium'),
        SOVRIUM_CSS_FILE: cssPath,
      },
      timeout: 110_000,
    })
    expect(
      exitCode,
      `sovrium build failed before any stylesheet was written:\n${stdout}${stderr}`
    ).toBe(0)
    return { cssPath, css: await readFile(cssPath, 'utf-8') }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * Boot `configPath` in production against `cssPath`, fetch the stylesheet, and
 * hand back the served CSS with the whole console output. Every stale-file
 * criterion asserts on both: what reached the wire, and what the operator read.
 */
async function serveInProduction(
  configPath: string,
  cssPath: string,
  options?: {
    /** Further requests to make while the server is up — the console's stylesheet, say. */
    readonly alsoFetch?: (url: string) => Promise<void>
    /** Extra environment, spread AFTER `SOVRIUM_CSS_FILE` so a caller can scrub it. */
    readonly env?: Record<string, string>
  }
): Promise<{ readonly css: string; readonly output: string; readonly startupOutput: string }> {
  // `let` + assignment inside the request callback is how `captureRuntimeOutput`
  // hands a response back; the server is gone once the helper resolves.
  let css = ''
  const { startupOutput, runtimeOutput } = await captureRuntimeOutput(
    configPath,
    async (url) => {
      const response = await fetch(`${url}/assets/output.css`)
      expect(response.status).toBe(200)
      css = await response.text()
      await options?.alsoFetch?.(url)
    },
    {
      env: {
        NODE_ENV: 'production',
        PORT: '0',
        AUTH_SECRET: 'test-secret-for-e2e-testing',
        SOVRIUM_CSS_FILE: cssPath,
        ...options?.env,
      },
    }
  )
  return { css, startupOutput, output: `${startupOutput}${runtimeOutput}` }
}

/**
 * The stylesheet the operator console links, read the way a browser would:
 * the console's stylesheet lives at a content-addressed URL
 * (`/assets/output-<hash>.css`) that only its rendered pages know, so the
 * sign-in page is fetched first and its `<link>` followed.
 */
async function fetchConsoleStylesheet(url: string): Promise<string> {
  const page = await fetch(`${url}${CONSOLE_LOGIN_PATH}`)
  expect(page.status, 'the console sign-in page did not render').toBe(200)
  const html = await page.text()
  const href = /href="(\/assets\/output-[a-f0-9]{8}\.css)"/.exec(html)?.[1]
  expect(
    href,
    `the console sign-in page links no versioned stylesheet:\n${html.slice(0, 600)}`
  ).toBeDefined()
  const response = await fetch(`${url}${href}`)
  expect(response.status).toBe(200)
  return response.text()
}

/**
 * The three things every ignored file has in common: it never reached the
 * wire (the caller asserts the sentinel's absence), the stylesheet that did
 * is a real compile, and the operator was told exactly once, by path, with the
 * startup report saying the same in its CSS line.
 */
function expectStaleFileSetAside(
  served: { readonly css: string; readonly output: string; readonly startupOutput: string },
  cssPath: string
): void {
  expect(served.css.length, 'the served stylesheet is not a real compile').toBeGreaterThan(100)
  expect(served.startupOutput).not.toContain(CSS_LOADED_FROM_FILE)
  expect(served.startupOutput).toContain(STALE_PRECOMPILED_REPORT)
  expect(served.output).toContain(STALE_PRECOMPILED_WARNING)
  expect(served.output).toContain(cssPath)
  expect(
    countOccurrences(served.output, STALE_PRECOMPILED_WARNING),
    `the stale-file warning is printed once per boot, not once per read:\n${served.output}`
  ).toBe(1)
}

/**
 * CLI-START-PRODUCTION-001 — a file this engine built for this config is
 * served exactly as it is on disk, stamp line first.
 */
async function expectStampedFileServedVerbatim(prefix: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${prefix}-`))
  const app = undesignedApp('production-stamped')
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    // GIVEN: a pre-compiled file `sovrium build` wrote for this very config,
    // with a sentinel appended so "served verbatim" can be told from "compiled
    // to the same bytes".
    const built = await buildPrecompiledStylesheet(app, dir)
    const [stampLine] = built.css.split('\n')
    expect(
      stampLine,
      `the built file's first line is not a stamp:\n${built.css.slice(0, 200)}`
    ).toMatch(PRECOMPILED_STAMP_LINE)
    const sentinel = '/* STAMPED_FILE_SENTINEL */'
    await writeFile(built.cssPath, `${built.css}\n${sentinel}\n`)

    // WHEN: the same config starts in production with that file
    const served = await serveInProduction(configPath, built.cssPath)

    // THEN: the file is what reaches the wire — sentinel included, stamp line
    // first — and the startup report says it was loaded, not compiled.
    expect(served.css).toContain(sentinel)
    expect(served.css.split('\n')[0]).toBe(stampLine)
    expect(served.startupOutput).toContain(CSS_LOADED_FROM_FILE)
    expect(served.output).not.toContain(STALE_PRECOMPILED_WARNING)
  } finally {
    await cleanupTempConfigFile(configPath)
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-PRODUCTION-008 — a file with no stamp line (every file written
 * before stamps existed) is stale by definition.
 */
async function expectUnstampedFileIgnoredInProduction(prefix: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${prefix}-`))
  const cssPath = join(dir, 'output.css')
  const configPath = await createTempConfigFile(
    JSON.stringify(undesignedApp('production-unstamped')),
    'json'
  )
  try {
    // GIVEN: a file that carries no stamp — a stylesheet whose first line is
    // anything but a stamp
    const sentinel = 'UNSTAMPED_FILE_SENTINEL'
    await writeFile(cssPath, `/* pre-compiled ${sentinel} */ body { margin: 0; }`)

    // WHEN: production starts against it
    const served = await serveInProduction(configPath, cssPath)

    // THEN: not one byte of the file is served; the stylesheet is compiled
    // afresh and the operator is warned once, by path
    expect(served.css).not.toContain(sentinel)
    expectStaleFileSetAside(served, cssPath)
  } finally {
    await cleanupTempConfigFile(configPath)
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-PRODUCTION-009 — a well-formed stamp that names a hash this engine
 * does not compute is another engine's file.
 */
async function expectForeignStampIgnored(prefix: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${prefix}-`))
  const cssPath = join(dir, 'output.css')
  const configPath = await createTempConfigFile(
    JSON.stringify(undesignedApp('production-foreign-stamp')),
    'json'
  )
  try {
    // GIVEN: a file carrying a stamp line in the right SHAPE but a hash no
    // engine produces — the file an older or newer engine would have written
    const sentinel = 'FOREIGN_STAMP_SENTINEL'
    const foreignStamp = `/*! sovrium-css ${'0'.repeat(64)} */`
    expect(foreignStamp, 'the control stamp must itself be well-formed').toMatch(
      PRECOMPILED_STAMP_LINE
    )
    await writeFile(cssPath, `${foreignStamp}\n/* ${sentinel} */ body { margin: 0; }\n`)

    // WHEN: production starts against it
    const served = await serveInProduction(configPath, cssPath)

    // THEN: ignored, compiled afresh, warned once
    expect(served.css).not.toContain(sentinel)
    expect(served.css.split('\n')[0]).not.toBe(foreignStamp)
    expectStaleFileSetAside(served, cssPath)
  } finally {
    await cleanupTempConfigFile(configPath)
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-PRODUCTION-010 — the file was built by THIS engine, but for a
 * design the config no longer declares. The stamp covers the design, so the
 * mismatch is caught the same way as an engine change.
 *
 * The scenario runs in this direction on purpose: "build with, start without"
 * is the order in which an unstamped file would leak the removed design's
 * tokens onto every page, and the declared colour is the positive control that
 * makes the leak observable on the wire. (A designed app served from the file
 * it was built for is -012.)
 */
async function expectDesignMismatchIgnored(prefix: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${prefix}-`))
  const designed = {
    ...undesignedApp('production-design-removed'),
    design: { colors: { primary: '#FF5733' } },
  }
  const configPath = await createTempConfigFile(
    JSON.stringify(undesignedApp('production-design-removed')),
    'json'
  )
  try {
    // GIVEN: a file built under `design.colors.primary: '#FF5733'` — the
    // positive control: that colour IS in the file, so its absence from the
    // wire below cannot be an accident of the design never compiling
    const built = await buildPrecompiledStylesheet(designed, dir)
    expect(built.css).toMatch(/--primary:\s*#FF5733/i)

    // WHEN: the SAME config, with `design` removed, starts in production on
    // that file
    const served = await serveInProduction(configPath, built.cssPath)

    // THEN: no token derived from the removed design reaches the wire; the
    // stylesheet is compiled afresh for the config as it now stands
    expect(served.css).not.toMatch(/#FF5733/i)
    expectStaleFileSetAside(served, built.cssPath)
  } finally {
    await cleanupTempConfigFile(configPath)
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-PRODUCTION-011 — development reads the file only when
 * `SOVRIUM_CSS_FILE` names it (the default development path is PRODUCTION-003),
 * and applies the same stamp check when it does. A developer pointing at a
 * stale file gets the same one warning and a fresh compile, not the file.
 */
async function expectStaleFileIgnoredInDevelopment(prefix: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${prefix}-`))
  const cssPath = join(dir, 'output.css')
  const configPath = await createTempConfigFile(
    JSON.stringify(undesignedApp('development-unstamped')),
    'json'
  )
  try {
    // GIVEN: an unstamped file, named by the environment
    const sentinel = 'DEV_UNSTAMPED_SENTINEL'
    await writeFile(cssPath, `/* ${sentinel} */ body { margin: 0; }`)

    // WHEN: the server starts in development mode (the default) with
    // SOVRIUM_CSS_FILE pointing at it, and the stylesheet is fetched
    let css = ''
    const { startupOutput, runtimeOutput } = await captureRuntimeOutput(
      configPath,
      async (url) => {
        const response = await fetch(`${url}/assets/output.css`)
        expect(response.status).toBe(200)
        css = await response.text()
      },
      { env: { SOVRIUM_CSS_FILE: cssPath } }
    )

    // THEN: the file is set aside exactly as in production
    expect(css).not.toContain(sentinel)
    expectStaleFileSetAside(
      { css, startupOutput, output: `${startupOutput}${runtimeOutput}` },
      cssPath
    )
  } finally {
    await cleanupTempConfigFile(configPath)
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The same page-only app, declaring a design. The stamp, not the app's shape,
 * decides whether production reads its file, so a designed app does not compile
 * at every start.
 */
const designedApp = (name: string) => ({
  ...undesignedApp(name),
  design: { colors: { primary: '#FF5733' } },
})

/**
 * CLI-START-PRODUCTION-012 — a designed app is served from the file
 * `sovrium build` wrote for it, exactly as an undesigned one is (-001): the
 * stamp already names the design, so the stamp is the whole gate. The console
 * mounted beside it compiles its own stylesheet — one carrying the scoped
 * design-system layer the operator's file never holds — and that compile is
 * not a stale-file event: the file is this engine's and this config's, so no
 * warning is printed for it.
 */
async function expectDesignedBuildServedVerbatim(prefix: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${prefix}-`))
  const app = designedApp('production-designed-stamped')
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    // GIVEN: a file `sovrium build` wrote for this designed config — the
    // declared colour IS in it (positive control) — with a sentinel appended
    const built = await buildPrecompiledStylesheet(app, dir)
    const [stampLine] = built.css.split('\n')
    expect(
      stampLine,
      `the built file's first line is not a stamp:\n${built.css.slice(0, 200)}`
    ).toMatch(PRECOMPILED_STAMP_LINE)
    expect(built.css).toMatch(/--primary:\s*#FF5733/i)
    const sentinel = '/* DESIGNED_BUILD_SENTINEL */'
    await writeFile(built.cssPath, `${built.css}\n${sentinel}\n`)

    // WHEN: the same config starts in production with that file, and both the
    // operator's stylesheet and the console's are fetched
    let consoleCss = ''
    const served = await serveInProduction(configPath, built.cssPath, {
      alsoFetch: async (url) => {
        consoleCss = await fetchConsoleStylesheet(url)
      },
    })

    // THEN: the operator's stylesheet is the file, sentinel and stamp line
    // included, and the startup report says it was loaded, not compiled
    expect(served.css).toContain(sentinel)
    expect(served.css.split('\n')[0]).toBe(stampLine)
    expect(served.css).toMatch(/--primary:\s*#FF5733/i)
    expect(served.startupOutput).toContain(CSS_LOADED_FROM_FILE)
    expect(served.output).not.toContain(PRECOMPILED_FILE_MISSING)

    // THEN: the console's stylesheet is its own compile — scoped layer present,
    // sentinel absent — and nothing about it reads as a stale file
    expect(consoleCss).not.toContain(sentinel)
    expect(consoleCss).toContain(CONSOLE_SCOPE_MARKER)
    expect(served.output).not.toContain(STALE_PRECOMPILED_WARNING)
  } finally {
    await cleanupTempConfigFile(configPath)
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * CLI-START-PRODUCTION-013 — the pre-compiled file lives in the data
 * directory, so `SOVRIUM_DATA_DIR` moves it for `build` and `start` alike:
 * `<data dir>/output.css`, beside the database. `SOVRIUM_CSS_FILE` still names
 * a path of its own when set (-006); here it is scrubbed to an empty string,
 * since the E2E harness exports one and an inherited value would turn this
 * criterion into -006 again.
 *
 * The build runs with a working directory that holds no `.sovrium/` of its own:
 * a file written to `./.sovrium/output.css` is then visibly NOT in the data
 * directory, instead of coinciding with it by accident.
 */
async function expectDataDirFileBuiltAndServed(prefix: string): Promise<void> {
  const workspace = await mkdtemp(join(tmpdir(), `sovrium-${prefix}-`))
  const dataDir = join(workspace, 'data')
  const cssPath = join(dataDir, 'output.css')
  const app = undesignedApp('production-data-dir')
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    // GIVEN: `sovrium build` run under SOVRIUM_DATA_DIR, with SOVRIUM_CSS_FILE unset
    const { stdout, stderr, exitCode } = await captureCliCommand('build', [configPath], {
      env: {
        SOVRIUM_OUTPUT_DIR: join(workspace, 'dist'),
        SOVRIUM_DATA_DIR: dataDir,
        SOVRIUM_CSS_FILE: '',
      },
      cwd: workspace,
      timeout: 110_000,
    })
    expect(exitCode, `sovrium build failed:\n${stdout}${stderr}`).toBe(0)

    // THEN: the stylesheet is in the data directory, stamped, and the build
    // names that path
    // `access` resolves with `null` under Bun and `undefined` under Node, so
    // existence is read as a boolean, the way `expectFileExists` reads it.
    await expect(
      access(cssPath).then(
        () => true,
        () => false
      ),
      `no pre-compiled stylesheet at ${cssPath}; the build printed:\n${stdout}`
    ).resolves.toBe(true)
    const css = await readFile(cssPath, 'utf-8')
    expect(css.split('\n')[0]).toMatch(PRECOMPILED_STAMP_LINE)
    expect(stdout).toContain(cssPath)
    const sentinel = '/* DATA_DIR_FILE_SENTINEL */'
    await writeFile(cssPath, `${css}\n${sentinel}\n`)

    // WHEN: production starts under the same data directory, SOVRIUM_CSS_FILE
    // still unset
    const served = await serveInProduction(configPath, '', { env: { SOVRIUM_DATA_DIR: dataDir } })

    // THEN: that file is what reaches the wire, and the report says so
    expect(served.css).toContain(sentinel)
    expect(served.startupOutput).toContain(CSS_LOADED_FROM_FILE)
    expect(served.output).not.toContain(PRECOMPILED_FILE_MISSING)
    expect(served.output).not.toContain(STALE_PRECOMPILED_WARNING)
  } finally {
    await cleanupTempConfigFile(configPath)
    await rm(workspace, { recursive: true, force: true })
  }
}

/**
 * CLI-START-PRODUCTION-014 — the console mounted beside an undesigned app is
 * never served the operator's file, even when that file carries the GENERIC
 * stamp: the one the E2E harness writes once per run, for no app at all, and
 * hands every test server, which an undesigned app accepts because the generic
 * compile is a sound superset of its own. The console's stylesheet carries a
 * scoped design-system layer the generic compile does not, so a gate that read
 * only the stamp — and let the scope out of it — would hand the console a
 * stylesheet in which its design-system section resolves nothing. The
 * operator's own page keeps the fast path (positive control), and no stale-file
 * warning is printed: the file is right for the app it is served to.
 *
 * The generic file is the harness's own (`TEST_PRECOMPILED_CSS_PATH`), COPIED
 * beside this test with a sentinel appended: `sovrium build` never writes the
 * generic stamp — an app's own build stamps the narrower candidate set it
 * declares — and the shared file is read by every worker, so it is never
 * written here.
 */
async function expectConsoleCompiledBesideOperatorFile(prefix: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${prefix}-`))
  const app = undesignedApp('production-console-scope')
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    // GIVEN: a private copy of the harness's generic file, sentinel appended
    const genericPath = process.env.TEST_PRECOMPILED_CSS_PATH ?? ''
    expect(genericPath, 'the E2E harness wrote no generic pre-compiled stylesheet').not.toBe('')
    const generic = await readFile(genericPath, 'utf-8')
    expect(generic.split('\n')[0]).toMatch(PRECOMPILED_STAMP_LINE)
    const cssPath = join(dir, 'generic.css')
    const sentinel = '/* OPERATOR_FILE_SENTINEL */'
    await writeFile(cssPath, `${generic}\n${sentinel}\n`)

    // WHEN: production starts on it and both stylesheets are fetched
    let consoleCss = ''
    const served = await serveInProduction(configPath, cssPath, {
      alsoFetch: async (url) => {
        consoleCss = await fetchConsoleStylesheet(url)
      },
    })

    // THEN: the operator's page is served the file; the console is served a
    // compile of its own, scoped layer and all; nobody is warned
    expect(served.css).toContain(sentinel)
    expect(served.startupOutput).toContain(CSS_LOADED_FROM_FILE)
    expect(consoleCss).not.toContain(sentinel)
    expect(consoleCss).toContain(CONSOLE_SCOPE_MARKER)
    expect(served.output).not.toContain(STALE_PRECOMPILED_WARNING)
  } finally {
    await cleanupTempConfigFile(configPath)
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The watched config for CLI-START-WATCH-014: a TypeScript config whose
 * evaluation the test can see and stretch. When `holdBootRead` is set, the
 * module writes `markerPath` the moment Bun evaluates it (its source has been
 * read) and then holds the boot for two seconds with a top-level await — a
 * slow config, deterministically. The edited version holds nothing.
 */
const bootReadRaceApp = (text: string, markerPath: string, holdBootRead: boolean): string =>
  [
    "import { writeFileSync } from 'node:fs'",
    '',
    ...(holdBootRead
      ? [
          `writeFileSync(${JSON.stringify(markerPath)}, String(Date.now()))`,
          'await new Promise((resolve) => setTimeout(resolve, 2000))',
          '',
        ]
      : []),
    'export default {',
    "  name: 'boot-read-race-app',",
    `  pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: '${text}' }] }],`,
    '}',
    '',
  ].join('\n')

/**
 * CLI-START-WATCH-014 — a save made while the boot is reading the config is
 * served, at boot or by a reload, without a further save.
 *
 * GIVEN a TypeScript config serving `Spring catalogue`, booted with --watch,
 *       whose evaluation holds the boot for two seconds after its source was read
 * WHEN the file is saved with `Summer catalogue` inside that window — after the
 *      boot read, before the watcher has recorded what it serves
 * THEN the server ends up serving `Summer catalogue` with no further save.
 *
 * The fingerprint is taken of what the boot read, and compared once the watcher
 * is up. Taken of the SAVED bytes while the server runs the bytes read before the
 * save, it would judge the save "already served" and no reload would ever come.
 */
async function expectSaveDuringBootReadToBeServed(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-boot-read-race-'))
  const configPath = join(dir, 'app.ts')
  const markerPath = join(dir, 'boot-read.marker')
  await writeFile(configPath, bootReadRaceApp('Spring catalogue', markerPath, true), 'utf-8')

  // The save is made by a poller started BEFORE the boot: it fires as soon as
  // the config has been evaluated, inside the two-second hold.
  let savedDuringBoot = false
  const saver = (async () => {
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      const read = await access(markerPath).then(
        () => true,
        () => false
      )
      if (read) {
        await writeFile(configPath, bootReadRaceApp('Summer catalogue', markerPath, false), 'utf-8')
        savedDuringBoot = true
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  })()

  try {
    const cli = await bootWatchedCli(configPath)
    try {
      await saver
      // Control: the save really landed while the boot was in progress — the
      // watcher was not yet up when the boot read the config
      expect(savedDuringBoot, `the boot never evaluated the config:\n${cli.output()}`).toBe(true)

      // THEN: the saved change is served — at boot or by a reload — with no further save
      const deadline = Date.now() + 30_000
      let last = await probe(cli.url)
      while (Date.now() < deadline && !last?.body.includes('Summer catalogue')) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        last = await probe(cli.url)
      }
      expect(
        last?.body,
        `the save made during the boot was taken as already served, so the server kept ` +
          `the version read before it:\n${cli.output()}`
      ).toContain('Summer catalogue')
    } finally {
      await cli.cleanup()
    }
  } finally {
    await saver.catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The linked module for CLI-START-WATCH-015: the pages a TypeScript root
 * imports. When `holdBootRead` is set, the module writes `markerPath` the
 * moment Bun evaluates it (its source has been read, as part of the root's
 * import graph) and then holds the boot for two seconds with a top-level
 * await. The edited version holds nothing.
 */
const bootReadRacePages = (text: string, markerPath: string, holdBootRead: boolean): string =>
  [
    "import { writeFileSync } from 'node:fs'",
    '',
    ...(holdBootRead
      ? [
          `writeFileSync(${JSON.stringify(markerPath)}, String(Date.now()))`,
          'await new Promise((resolve) => setTimeout(resolve, 2000))',
          '',
        ]
      : []),
    `export const pages = [{ name: 'home', path: '/', components: [{ type: 'text', content: '${text}' }] }]`,
    '',
  ].join('\n')

/** The root for CLI-START-WATCH-015: it only imports its pages, and never changes. */
const LINKED_RACE_ROOT = [
  "import { pages } from './pages'",
  '',
  "export default { name: 'boot-read-linked-race-app', pages }",
  '',
].join('\n')

/**
 * CLI-START-WATCH-015 — a save made to a LINKED module while the boot is
 * reading the config is served, at boot or by a reload, without a further save.
 *
 * GIVEN a TypeScript root importing `./pages.ts`, which serves `Spring
 *       catalogue`, booted with --watch, the module holding the boot for two
 *       seconds after its source was read
 * WHEN `pages.ts` is saved with `Summer catalogue` inside that window — the
 *      root is not touched
 * THEN the server ends up serving `Summer catalogue` with no further save.
 *
 * Comparing only the ROOT's text with the text the boot read would let a save
 * to a linked module pass as "what is served". The comparison has to cover
 * every file of the graph: one modified after the boot began reading is
 * reloaded.
 */
async function expectLinkedSaveDuringBootReadToBeServed(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-boot-read-linked-race-'))
  const configPath = join(dir, 'app.ts')
  const pagesPath = join(dir, 'pages.ts')
  const markerPath = join(dir, 'boot-read.marker')
  await writeFile(configPath, LINKED_RACE_ROOT, 'utf-8')
  await writeFile(pagesPath, bootReadRacePages('Spring catalogue', markerPath, true), 'utf-8')

  // The save is made by a poller started BEFORE the boot: it fires as soon as
  // the linked module has been evaluated, inside the two-second hold.
  let savedDuringBoot = false
  const saver = (async () => {
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      const read = await access(markerPath).then(
        () => true,
        () => false
      )
      if (read) {
        await writeFile(
          pagesPath,
          bootReadRacePages('Summer catalogue', markerPath, false),
          'utf-8'
        )
        savedDuringBoot = true
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  })()

  try {
    const cli = await bootWatchedCli(configPath)
    try {
      await saver
      // Control: the save really landed while the boot was evaluating the
      // linked module, and the root was never written after it was created
      expect(savedDuringBoot, `the boot never evaluated pages.ts:\n${cli.output()}`).toBe(true)
      expect(await readFile(configPath, 'utf-8')).toBe(LINKED_RACE_ROOT)

      // THEN: the saved module is served — at boot or by a reload — with no further save
      const deadline = Date.now() + 30_000
      let last = await probe(cli.url)
      while (Date.now() < deadline && !last?.body.includes('Summer catalogue')) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        last = await probe(cli.url)
      }
      expect(
        last?.body,
        `the save made to pages.ts during the boot was taken as already served, so the ` +
          `server kept the version read before it:\n${cli.output()}`
      ).toContain('Summer catalogue')
    } finally {
      await cli.cleanup()
    }
  } finally {
    await saver.catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * A plant nursery's catalogue, for CLI-START-WATCH-016: one table, and a page
 * naming the catalogue so a response shows which configuration serves.
 */
const plantNursery = (
  heading: string,
  fields: readonly { readonly id: number; readonly name: string; readonly type: string }[]
) =>
  ({
    name: 'plant-nursery',
    tables: [{ id: 1, name: 'plants', fields }],
    pages: [
      { name: 'home', path: '/', components: [{ type: 'text', element: 'h1', content: heading }] },
    ],
  }) as unknown as AppEncoded

/** What `sovrium validate` prints for a config naming an unknown field type. */
const UNKNOWN_FIELD_TYPE_SENTENCE = 'Unknown field type "colour-swatch" in field "leaf_colour".'

test.describe('US-CLI-STARTING-SERVER-RUNTIME-MODES: CLI Start Command - Runtime Modes', () => {
  test.setTimeout(120_000)

  test.afterEach(async () => {
    const dirs = runDirs.splice(0)
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {})))
  })

  // ============================================================================
  // Environment Variable Configuration (CLI-START-ENV-001..011)
  // ============================================================================

  test(
    'CLI-START-ENV-001: should load inline JSON from APP_SCHEMA environment variable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: APP_SCHEMA with inline JSON string
      const jsonSchema = JSON.stringify({
        name: 'env-json-app',
        description: 'App loaded from inline JSON in environment variable',
      })

      // WHEN: Starting server without file path argument (using env var only)
      const result = await captureCliOutputWithEnv({
        APP_SCHEMA: jsonSchema,
        PORT: '0', // Auto-select port
      })

      // THEN: Server starts successfully with schema from environment variable
      expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
      expect(result.output).toMatch(/http:\/\/localhost:\d+/)
    }
  )

  test(
    'CLI-START-ENV-002: should load inline YAML from APP_SCHEMA environment variable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: APP_SCHEMA with inline YAML string
      const yamlSchema = `
name: env-yaml-app
description: App loaded from inline YAML in environment variable
version: 1.0.0
`

      // WHEN: Starting server without file path argument (using env var only)
      const result = await captureCliOutputWithEnv({
        APP_SCHEMA: yamlSchema,
        PORT: '0',
      })

      // THEN: Server starts successfully with schema from environment variable
      expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
      expect(result.output).toMatch(/http:\/\/localhost:\d+/)
    }
  )

  test(
    'CLI-START-ENV-003: should load schema from remote JSON URL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: HTTP server serving JSON schema
      const jsonSchema = JSON.stringify({
        name: 'remote-json-app',
        description: 'App loaded from remote JSON URL',
      })

      const mockServer = await createMockHttpServer(jsonSchema, 'application/json')

      try {
        // WHEN: Starting server with URL in APP_SCHEMA
        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: mockServer.url,
          PORT: '0',
        })

        // THEN: Server fetches and loads schema from URL
        expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(result.output).toMatch(/http:\/\/localhost:\d+/)
      } finally {
        await mockServer.cleanup()
      }
    }
  )

  test(
    'CLI-START-ENV-004: should load schema from remote YAML URL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: HTTP server serving YAML schema
      const yamlSchema = `
name: remote-yaml-app
description: App loaded from remote YAML URL
version: 2.0.0
`

      const mockServer = await createMockHttpServer(yamlSchema, 'application/x-yaml')

      try {
        // WHEN: Starting server with URL in APP_SCHEMA
        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: mockServer.url,
          PORT: '0',
        })

        // THEN: Server fetches and loads schema from URL
        expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(result.output).toMatch(/http:\/\/localhost:\d+/)
      } finally {
        await mockServer.cleanup()
      }
    }
  )

  test(
    'CLI-START-ENV-005: should prioritize file path argument over environment variable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Both file path argument AND APP_SCHEMA environment variable
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-test-'))
      const configPath = join(tempDir, 'config.json')

      const fileSchema = {
        name: 'file-config-app',
        description: 'App from file (should be used)',
      }

      const envSchema = JSON.stringify({
        name: 'env-config-app',
        description: 'App from environment variable (should be ignored)',
      })

      await writeFile(configPath, JSON.stringify(fileSchema))

      try {
        // WHEN: Starting server with both file path AND environment variable
        const result = await captureCliOutputWithEnv(
          {
            APP_SCHEMA: envSchema,
            PORT: '0',
          },
          [configPath]
        )

        // THEN: Server starts successfully (file path schema was used)
        // App name/description are debug-only; server starting proves valid schema was loaded
        expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(result.output).toMatch(/Server ready/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-ENV-006: should handle invalid JSON in environment variable with clear error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: APP_SCHEMA with invalid JSON
      const invalidJson = '{ "name": "test", "invalid": }'

      // WHEN: Attempting to start server with invalid JSON in environment variable
      const result = await captureCliOutputWithEnv({
        APP_SCHEMA: invalidJson,
        PORT: '0',
      })

      // THEN: CLI displays error message about invalid JSON
      expect(result.output).toContain('Error')
      expect(result.output.toLowerCase()).toMatch(/invalid|parse|json/)
      expect(result.exitCode).not.toBe(0)
    }
  )

  test(
    'CLI-START-ENV-007: should handle invalid YAML in environment variable with clear error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: APP_SCHEMA with invalid YAML
      const invalidYaml = `
name: test-app
description: "unclosed quote
version: 1.0.0
`

      // WHEN: Attempting to start server with invalid YAML in environment variable
      const result = await captureCliOutputWithEnv({
        APP_SCHEMA: invalidYaml,
        PORT: '0',
      })

      // THEN: CLI displays error message about invalid YAML
      expect(result.output).toContain('Error')
      expect(result.output.toLowerCase()).toMatch(/invalid|parse|yaml/)
      expect(result.exitCode).not.toBe(0)
    }
  )

  test(
    'CLI-START-ENV-008: should handle unreachable URL with clear error message',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: APP_SCHEMA with unreachable URL
      const unreachableUrl = 'http://localhost:99999/nonexistent-schema.json'

      // WHEN: Attempting to start server with unreachable URL
      const result = await captureCliOutputWithEnv({
        APP_SCHEMA: unreachableUrl,
        PORT: '0',
      })

      // THEN: CLI displays a clear, operator-actionable error and exits non-zero.
      // Port 99999 is out of the valid TCP range, so `new URL()` rejects it as
      // `invalid-url`, which the boot-time SSRF guard reports as a "Blocked
      // outbound schema URL … (SSRF guard)" failure BEFORE any network attempt
      // (the guard's invalid-url branch precedes the
      // SOVRIUM_ALLOW_PRIVATE_OUTBOUND opt-out, so the opt-out cannot route
      // around it). A well-formed loopback URL would instead fail to connect.
      // Either message satisfies the test's intent, so the matcher accepts the
      // SSRF-guard `blocked` wording too. The guard message still embeds the
      // offending URL, so the `toContain(unreachableUrl)` check holds.
      expect(result.output).toContain('Error')
      expect(result.output.toLowerCase()).toMatch(/failed|fetch|connect|network|blocked/)
      expect(result.output).toContain(unreachableUrl)
      expect(result.exitCode).not.toBe(0)
    }
  )

  test(
    'CLI-START-ENV-009: should handle URL returning non-schema content with clear error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: HTTP server returning HTML instead of schema
      const htmlContent = '<html><body>Not a schema</body></html>'
      const mockServer = await createMockHttpServer(htmlContent, 'text/html')

      try {
        // WHEN: Attempting to start server with URL returning non-schema content
        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: mockServer.url,
          PORT: '0',
        })

        // THEN: CLI displays error message about invalid schema content
        expect(result.output).toContain('Error')
        expect(result.output.toLowerCase()).toMatch(/invalid|schema|parse/)
        expect(result.exitCode).not.toBe(0)
      } finally {
        await mockServer.cleanup()
      }
    }
  )

  test(
    'CLI-START-ENV-010: should auto-detect JSON format from Content-Type header',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: URL with .schema extension (ambiguous) but application/json Content-Type
      const jsonSchema = JSON.stringify({
        name: 'content-type-json-app',
        description: 'Format detected from Content-Type header',
      })

      const mockServer = await createMockHttpServer(jsonSchema, 'application/json')

      try {
        // WHEN: Starting server with URL (format detected from Content-Type)
        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: mockServer.url,
          PORT: '0',
        })

        // THEN: Server correctly detects JSON format from Content-Type header
        expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(result.output).toContain('Server ready')
      } finally {
        await mockServer.cleanup()
      }
    }
  )

  test(
    'CLI-START-ENV-011: should auto-detect YAML format from file extension in URL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: HTTP server serving YAML with .yaml extension in URL path
      const yamlSchema = `
name: extension-yaml-app
description: Format detected from .yaml file extension in URL
version: 3.0.0
`

      const http = await import('node:http')
      const server = http.createServer((req, res) => {
        const url = new URL(req.url || '', `http://${req.headers.host}`)
        if (url.pathname.endsWith('.yaml')) {
          res.writeHead(200, { 'Content-Type': 'text/plain' })
          res.end(yamlSchema)
        } else {
          res.writeHead(404)
          res.end('Not found')
        }
      })

      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve())
      })

      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('Failed to get server address')
      }

      const yamlUrl = `http://127.0.0.1:${address.port}/config.yaml`

      try {
        // WHEN: Starting server with .yaml URL (format detected from extension)
        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: yamlUrl,
          PORT: '0',
        })

        // THEN: Server correctly detects YAML format from file extension
        expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(result.output).toContain('Server ready')
      } finally {
        await new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()))
        })
      }
    }
  )

  test(
    'CLI-START-ENV-012: the query string of an APP_SCHEMA URL never decides the format — /config.yaml?download=config.json boots as YAML',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a bucket serving a YAML config as `binary/octet-stream` (what S3
      //        answers for an object uploaded without a type), so the
      //        Content-Type cannot decide and the URL has to. The PATH ends in
      //        .yaml; the query string, a download name, ends in .json.
      const yamlSchema = [
        'name: query-string-yaml-app',
        'description: The path says YAML, the download name in the query says JSON',
        '',
      ].join('\n')
      const mockServer = await createMockHttpServer(yamlSchema, 'binary/octet-stream')
      const schemaUrl = mockServer.url.replace(
        /\/schema$/,
        '/starters/config.yaml?download=config.json'
      )

      try {
        // WHEN: the server starts on that URL
        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: schemaUrl,
          PORT: '0',
        })

        // THEN: the path decided, and the server is ready. The whole URL ends in
        // `.json`: read as the format, it would hand the YAML document to the JSON
        // parser.
        expect(result.output).toContain('Server ready')
        expect(result.output).not.toMatch(/Failed to fetch or parse schema/)
      } finally {
        await mockServer.cleanup()
      }
    }
  )

  // ============================================================================
  // Production Mode (CLI-START-PRODUCTION-001..014)
  // ============================================================================

  test(
    'CLI-START-PRODUCTION-001: production should serve a pre-compiled stylesheet this engine built for this config byte for byte, stamp line first',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a file `sovrium build` wrote for this config, with a sentinel appended
      // WHEN: the same config starts in production with SOVRIUM_CSS_FILE naming it
      // THEN: the sentinel and the stamp line reach the wire unchanged, the startup
      // report says "CSS loaded from file", and no stale-file warning is printed
      await expectStampedFileServedVerbatim('prod-001')
    }
  )

  test(
    'CLI-START-PRODUCTION-008: production should ignore a pre-compiled stylesheet with no stamp line, warn once, and compile afresh',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an unstamped `/* pre-compiled */` file
      // WHEN: production starts against it
      // THEN: none of it is served, a real stylesheet is, the warning names the file
      // once, and the startup report reads "stale pre-compiled file ignored"
      await expectUnstampedFileIgnoredInProduction('prod-008')
    }
  )

  test(
    'CLI-START-PRODUCTION-009: production should ignore a pre-compiled stylesheet stamped by another engine, warn once, and compile afresh',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a file whose first line is `/*! sovrium-css 000…0 */` — a stamp this
      // engine never computes
      // WHEN: production starts against it
      // THEN: ignored, compiled afresh, warned once by path
      await expectForeignStampIgnored('prod-009')
    }
  )

  test(
    'CLI-START-PRODUCTION-010: production should ignore a pre-compiled stylesheet built for a design the config no longer declares',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a file built under `design.colors.primary: '#FF5733'`
      // WHEN: the same config with `design` removed starts in production on that file
      // THEN: no token derived from the removed design is served; the stylesheet is
      // compiled for the config as it stands, with one warning
      await expectDesignMismatchIgnored('prod-010')
    }
  )

  test(
    'CLI-START-PRODUCTION-011: development should ignore a stale file named by SOVRIUM_CSS_FILE the same way, with one warning',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an unstamped file named by SOVRIUM_CSS_FILE
      // WHEN: the server starts in development mode (the default)
      // THEN: the file is set aside, the stylesheet compiled, one warning printed
      await expectStaleFileIgnoredInDevelopment('dev-011')
    }
  )

  test(
    'CLI-START-PRODUCTION-012: production should serve a designed app from the pre-compiled stylesheet built for it, while the console compiles its own without a stale-file warning',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a file `sovrium build` wrote for a config declaring `design.colors.primary`,
      // sentinel appended
      // WHEN: the same config starts in production with SOVRIUM_CSS_FILE naming it
      // THEN: the operator's stylesheet is the file (sentinel, stamp line, colour),
      // the report reads "CSS loaded from file", the console's stylesheet is a
      // compile carrying the scoped layer, and no stale-file warning is printed
      await expectDesignedBuildServedVerbatim('prod-012')
    }
  )

  test(
    'CLI-START-PRODUCTION-013: build should write the pre-compiled stylesheet inside SOVRIUM_DATA_DIR and production should serve it from there',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: `sovrium build` run with SOVRIUM_DATA_DIR set and SOVRIUM_CSS_FILE unset
      // WHEN: the file is looked for, then production starts under the same data dir
      // THEN: `<data dir>/output.css` exists, stamped, named by the build output,
      // and is what production serves — "CSS loaded from file", no warning
      await expectDataDirFileBuiltAndServed('prod-013')
    }
  )

  test(
    'CLI-START-PRODUCTION-014: production should never serve the console from the operator pre-compiled file, even when that file carries the generic stamp',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the file `sovrium build` wrote for an undesigned app, sentinel appended
      // WHEN: production starts on it and the operator's and the console's
      // stylesheets are both fetched
      // THEN: the operator's is the file; the console's is a compile carrying
      // the scoped design-system layer; no stale-file warning is printed
      await expectConsoleCompiledBesideOperatorFile('prod-014')
    }
  )

  test(
    'CLI-START-PRODUCTION-002: missing pre-compiled file falls back to runtime CSS with warning',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: no pre-compiled CSS exists — use isolated non-existent path to avoid parallel interference
      const { mkdtemp } = await import('node:fs/promises')
      const { tmpdir } = await import('node:os')
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-prod-002-'))
      const missingCssPath = join(tempDir, 'does-not-exist.css')

      const config = JSON.stringify({
        name: 'missing-css-test',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home' },
            components: [],
          },
        ],
      })
      const configPath = await createTempConfigFile(config, 'json')

      try {
        // WHEN: starting server in production mode with SOVRIUM_CSS_FILE pointing to a missing file
        const { startupOutput } = await captureRuntimeOutput(
          configPath,
          async (url) => {
            // THEN: server should start and serve CSS via runtime fallback
            const response = await fetch(`${url}/assets/output.css`)
            const css = await response.text()
            expect(css.length).toBeGreaterThan(100)
          },
          {
            env: {
              NODE_ENV: 'production',
              PORT: '0',
              AUTH_SECRET: 'test-secret-for-e2e-testing',
              SOVRIUM_CSS_FILE: missingCssPath,
            },
          }
        )

        // THEN: startup output should contain fallback warning
        expect(startupOutput).toContain('Falling back to runtime compilation')
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-PRODUCTION-003: development ignores pre-compiled CSS',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project directory of its own, holding `app.yaml` and a
      // pre-compiled stylesheet at the DEFAULT path production reads,
      // `.sovrium/output.css`. That path is resolved against the server's cwd,
      // so the server is started FROM this directory — a file written into the
      // harness's own `.sovrium/` would be the checkout's data directory, and
      // removing it afterwards would take a live preview's database with it.
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-dev-ignores-css-'))
      await mkdir(join(dir, '.sovrium'), { recursive: true })
      await writeFile(
        join(dir, '.sovrium', 'output.css'),
        '/* MARKER_PRECOMPILED_SHOULD_NOT_APPEAR */'
      )
      await writeFile(
        join(dir, 'app.yaml'),
        [
          'name: dev-ignore-test',
          'pages:',
          '  - name: home',
          '    path: /',
          '    meta: { lang: en, title: Home, description: Home }',
          '    components: []',
          '',
        ].join('\n')
      )

      try {
        // WHEN: starting the server in development mode (the default) from that
        // directory. `SOVRIUM_CSS_FILE` is emptied because the E2E harness
        // otherwise names its generic pre-compiled file, and development DOES
        // read a file that variable names (PRODUCTION-011) — the criterion is
        // about the default path, which development never reads.
        const server = await startCliInDirectory(dir, { env: { SOVRIUM_CSS_FILE: '' } })

        try {
          // THEN: the stylesheet is compiled at runtime, not read from the file
          const response = await fetch(`${server.url}/assets/output.css`)
          const css = await response.text()
          expect(css).not.toContain('MARKER_PRECOMPILED_SHOULD_NOT_APPEAR')
          expect(css.length).toBeGreaterThan(100) // Should contain real compiled CSS
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-PRODUCTION-004: startup log shows "CSS loaded from file" in production',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a pre-compiled stylesheet `sovrium build` wrote for this very
      // config at an isolated path — a stamped file this engine accepts
      // (an unstamped one is set aside: PRODUCTION-008)
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-prod-004-'))
      const app = undesignedApp('log-production-test')
      const { cssPath: customCssPath } = await buildPrecompiledStylesheet(app, tempDir)
      const configPath = await createTempConfigFile(JSON.stringify(app), 'json')

      try {
        // WHEN: starting in production mode and capturing startup output
        const { startupOutput } = await captureRuntimeOutput(configPath, async () => {}, {
          env: {
            NODE_ENV: 'production',
            PORT: '0',
            AUTH_SECRET: 'test-secret-for-e2e-testing',
            SOVRIUM_CSS_FILE: customCssPath,
          },
        })

        // THEN: startup log should indicate CSS was loaded from file
        expect(startupOutput).toContain('CSS loaded from file')
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-PRODUCTION-005: startup log shows "CSS compiled" in development',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a minimal app (no pre-compiled CSS needed)
      const config = JSON.stringify({
        name: 'log-dev-test',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home' },
            components: [],
          },
        ],
      })
      const configPath = await createTempConfigFile(config, 'json')

      try {
        // WHEN: starting in development mode
        const { startupOutput } = await captureRuntimeOutput(configPath, async () => {})

        // THEN: startup log should indicate CSS was compiled
        expect(startupOutput).toContain('CSS compiled')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-PRODUCTION-006: SOVRIUM_CSS_FILE env var overrides path in production',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a stylesheet `sovrium build` wrote for this config at a
      // non-default path, with a sentinel appended so "served from that path"
      // can be told from "compiled to the same bytes" (an unstamped file at
      // that path would be set aside instead: PRODUCTION-008)
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-custom-'))
      const app = undesignedApp('custom-path-production')
      const built = await buildPrecompiledStylesheet(app, tempDir)
      const customCssPath = built.cssPath
      await writeFile(customCssPath, `${built.css}\n/* CUSTOM_PATH_CSS */ body { color: red; }\n`)
      const configPath = await createTempConfigFile(JSON.stringify(app), 'json')

      try {
        // WHEN: starting server in production mode with custom SOVRIUM_CSS_FILE
        const server = await spawnProductionCli(configPath, { cssFile: customCssPath })

        try {
          // THEN: CSS should be served from the custom path
          const response = await fetch(`${server.url}/assets/output.css`)
          const css = await response.text()
          expect(css).toContain('CUSTOM_PATH_CSS')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-START-PRODUCTION-007: production serves CSS with correct Content-Type',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a pre-compiled stylesheet in a temp directory of this test's own,
      // named to the server through `SOVRIUM_CSS_FILE`. It is deliberately
      // unstamped: production sets such a file aside and compiles afresh
      // (PRODUCTION-008), and the Content-Type of what reaches the wire is the
      // same either way — which is all this criterion asserts.
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-prod-007-'))
      const cssPath = join(tempDir, 'output.css')
      await writeFile(cssPath, 'body { margin: 0; }')

      const config = JSON.stringify({
        name: 'content-type-test',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home' },
            components: [],
          },
        ],
      })
      const configPath = await createTempConfigFile(config, 'json')

      try {
        // WHEN: the server starts in production mode and the stylesheet is requested
        const server = await spawnProductionCli(configPath, { cssFile: cssPath })

        try {
          const response = await fetch(`${server.url}/assets/output.css`)

          // THEN: Content-Type is text/css
          expect(response.headers.get('content-type')).toContain('text/css')
          expect(response.status).toBe(200)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // Watch Mode (CLI-START-WATCH-001..007)
  // ============================================================================

  test(
    'CLI-START-WATCH-001: should activate watch mode with --watch flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid JSON config file
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'watch-mode-test',
          description: 'Testing --watch flag',
        }),
        'json'
      )

      try {
        // WHEN: Starting server with --watch flag
        const args = sovriumArgv(['start', configPath, '--watch'])
        const serverProcess = spawn(...args, {
          stdio: 'pipe',
          env: {
            ...process.env,
            PORT: '0',
            ...(await privateRunDirs()),
            ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
              SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
            }),
          },
        })

        const output = await new Promise<string>((resolve) => {
          const outputBuffer: string[] = []
          const handleOutput = (data: Buffer) => {
            const text = data.toString()
            outputBuffer.push(text)
            // Wait for watch message
            if (text.includes('[watch] Watching')) {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }
          }

          serverProcess.stdout?.on('data', handleOutput)
          serverProcess.stderr?.on('data', handleOutput)

          setTimeout(() => {
            serverProcess.kill()
            resolve(outputBuffer.join(''))
          }, 5000)
        })

        // THEN: Watch mode is activated and displays watch message
        expect(output).toContain('[watch] Watching')
        expect(output).toContain(configPath)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-002: should activate watch mode with -w short flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid YAML config file
      const configPath = await createTempConfigFile(
        `
name: watch-short-flag-test
description: Testing -w flag
`,
        'yaml'
      )

      try {
        // WHEN: Starting server with -w flag
        const args = sovriumArgv(['start', configPath, '-w'])
        const serverProcess = spawn(...args, {
          stdio: 'pipe',
          env: {
            ...process.env,
            PORT: '0',
            ...(await privateRunDirs()),
            ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
              SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
            }),
          },
        })

        const output = await new Promise<string>((resolve) => {
          const outputBuffer: string[] = []
          const handleOutput = (data: Buffer) => {
            const text = data.toString()
            outputBuffer.push(text)
            if (text.includes('[watch] Watching')) {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }
          }

          serverProcess.stdout?.on('data', handleOutput)
          serverProcess.stderr?.on('data', handleOutput)

          setTimeout(() => {
            serverProcess.kill()
            resolve(outputBuffer.join(''))
          }, 5000)
        })

        // THEN: Watch mode is activated with short flag
        expect(output).toContain('[watch] Watching')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-003: should reload server when JSON config file changes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Running server in watch mode with JSON config
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'original-app-name',
          description: 'Original description',
        }),
        'json'
      )

      try {
        const args = sovriumArgv(['start', configPath, '--watch'])
        const serverProcess = spawn(...args, {
          stdio: 'pipe',
          env: {
            ...process.env,
            PORT: '0',
            ...(await privateRunDirs()),
            ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
              SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
            }),
          },
        })

        const reloadOutput = await new Promise<string>((resolve) => {
          const outputBuffer: string[] = []
          let watchMessageSeen = false

          const handleOutput = (data: Buffer) => {
            const text = data.toString()
            outputBuffer.push(text)

            // Wait for watch mode to be ready
            if (!watchMessageSeen && text.includes('[watch] Watching')) {
              watchMessageSeen = true
              // WHEN: Config file is modified with new content
              setTimeout(async () => {
                await writeFile(
                  configPath,
                  JSON.stringify({
                    name: 'updated-app-name',
                    description: 'Updated description',
                  }),
                  'utf-8'
                )
              }, 500)
            }

            // Wait for reload completion
            if (watchMessageSeen && text.includes('[watch] Server reloaded')) {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }
          }

          serverProcess.stdout?.on('data', handleOutput)
          serverProcess.stderr?.on('data', handleOutput)

          setTimeout(() => {
            serverProcess.kill()
            resolve(outputBuffer.join(''))
          }, 10_000)
        })

        // THEN: Server detects change and reloads successfully
        expect(reloadOutput).toContain('[watch] Config changed — reloading…')
        expect(reloadOutput).toContain('[watch] Server reloaded')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-004: should reload server when YAML config file changes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Running server in watch mode with YAML config
      const configPath = await createTempConfigFile(
        `
name: original-yaml-app
description: Original YAML description
`,
        'yaml'
      )

      try {
        const args = sovriumArgv(['start', configPath, '--watch'])
        const serverProcess = spawn(...args, {
          stdio: 'pipe',
          env: {
            ...process.env,
            PORT: '0',
            ...(await privateRunDirs()),
            ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
              SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
            }),
          },
        })

        const reloadOutput = await new Promise<string>((resolve) => {
          const outputBuffer: string[] = []
          let watchMessageSeen = false

          const handleOutput = (data: Buffer) => {
            const text = data.toString()
            outputBuffer.push(text)

            if (!watchMessageSeen && text.includes('[watch] Watching')) {
              watchMessageSeen = true
              // WHEN: YAML config file is modified
              setTimeout(async () => {
                await writeFile(
                  configPath,
                  `
name: updated-yaml-app
description: Updated YAML description
version: 2.0.0
`,
                  'utf-8'
                )
              }, 500)
            }

            if (watchMessageSeen && text.includes('[watch] Server reloaded')) {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }
          }

          serverProcess.stdout?.on('data', handleOutput)
          serverProcess.stderr?.on('data', handleOutput)

          setTimeout(() => {
            serverProcess.kill()
            resolve(outputBuffer.join(''))
          }, 10_000)
        })

        // THEN: Server detects YAML change and reloads
        expect(reloadOutput).toContain('[watch] Config changed — reloading…')
        expect(reloadOutput).toContain('[watch] Server reloaded')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-005: should keep old server running when new config is invalid',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Running server in watch mode with valid config
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'stable-app',
          description: 'Stable configuration',
        }),
        'json'
      )

      try {
        const args = sovriumArgv(['start', configPath, '--watch'])
        const serverProcess = spawn(...args, {
          stdio: 'pipe',
          env: {
            ...process.env,
            PORT: '0',
            ...(await privateRunDirs()),
            ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
              SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
            }),
          },
        })

        const errorOutput = await new Promise<string>((resolve) => {
          const outputBuffer: string[] = []
          let watchMessageSeen = false

          const handleOutput = (data: Buffer) => {
            const text = data.toString()
            outputBuffer.push(text)

            if (!watchMessageSeen && text.includes('[watch] Watching')) {
              watchMessageSeen = true
              // WHEN: Config file is changed to invalid JSON (missing closing brace)
              setTimeout(async () => {
                await writeFile(
                  configPath,
                  `{
  "name": "broken-app",
  "description": "Missing closing brace"
`,
                  'utf-8'
                )
              }, 500)
            }

            // Wait for error message
            if (watchMessageSeen && text.includes('[watch] Reload failed')) {
              setTimeout(() => {
                serverProcess.kill()
                resolve(outputBuffer.join(''))
              }, 500)
            }
          }

          serverProcess.stdout?.on('data', handleOutput)
          serverProcess.stderr?.on('data', handleOutput)

          setTimeout(() => {
            serverProcess.kill()
            resolve(outputBuffer.join(''))
          }, 10_000)
        })

        // THEN: Server displays error but keeps running (doesn't crash)
        expect(errorOutput).toContain('[watch] Config changed — reloading…')
        expect(errorOutput).toContain('[watch] Reload failed')
        expect(errorOutput).not.toContain('[watch] Server reloaded')
        // Server process should still be running (killed by timeout, not by crash)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-006: should display watch status messages in correct sequence',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server starting in watch mode
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'message-test-app',
          description: 'Testing watch messages',
        }),
        'json'
      )

      try {
        const args = sovriumArgv(['start', configPath, '--watch'])
        const serverProcess = spawn(...args, {
          stdio: 'pipe',
          env: {
            ...process.env,
            PORT: '0',
            ...(await privateRunDirs()),
            ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
              SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
            }),
          },
        })

        const output = await new Promise<string>((resolve) => {
          const outputBuffer: string[] = []
          let watchMessageSeen = false

          const handleOutput = (data: Buffer) => {
            const text = data.toString()
            outputBuffer.push(text)

            if (!watchMessageSeen && text.includes('[watch] Watching')) {
              watchMessageSeen = true
              // WHEN: Config file is modified with new content
              setTimeout(async () => {
                await writeFile(
                  configPath,
                  JSON.stringify({
                    name: 'updated-message-test',
                    description: 'Updated for message test',
                  }),
                  'utf-8'
                )
              }, 500)
            }

            if (watchMessageSeen && text.includes('[watch] Server reloaded')) {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }
          }

          serverProcess.stdout?.on('data', handleOutput)
          serverProcess.stderr?.on('data', handleOutput)

          setTimeout(() => {
            serverProcess.kill()
            resolve(outputBuffer.join(''))
          }, 10_000)
        })

        // THEN: Messages appear in correct order with [watch] prefix
        // Watch mode activation
        expect(output).toContain('[watch] Watching')
        expect(output).toContain('for changes')

        // Change detection
        expect(output).toContain('[watch] Config changed — reloading…')

        // Success confirmation
        expect(output).toContain('[watch] Server reloaded')

        // Verify message order (watch → change → success)
        const watchIndex = output.indexOf('[watch] Watching')
        const changeIndex = output.indexOf('[watch] Config changed')
        const successIndex = output.indexOf('[watch] Server reloaded')

        expect(watchIndex).toBeLessThan(changeIndex)
        expect(changeIndex).toBeLessThan(successIndex)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-007: should not activate watch mode without --watch or -w flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Valid JSON config file
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'no-watch-test',
          description: 'Testing without watch flag',
        }),
        'json'
      )

      try {
        // WHEN: Starting server WITHOUT watch flag
        const result = await captureCliOutput(configPath, { env: { PORT: '0' } })

        // THEN: Server starts normally without watch mode messages
        expect(result.output).not.toContain('Watch mode: enabled')
        expect(result.output).not.toContain('[watch] Watching')
        expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-START-WATCH-008: should swap a metadata edit in place with a one-line summary and no boot banner',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A watched config whose first boot printed the full startup banner
      // WHEN: `description` — a top-level metadata key — is edited once
      // THEN: The reload window carries no banner labels and no `[server] stopped`,
      // exactly one `[watch] Server reloaded in <n>ms` summary, and across the whole
      // run exactly ONE `[server] listening on` line — the boot's.
      await expectShortReloadBanner()
    }
  )

  test(
    'CLI-START-WATCH-009: should keep serving on the same port when the new config breaks CSS compilation',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // Real CSS compilation (no precompiled fast path) on a cold `bun run`.
      test.setTimeout(300_000)
      // GIVEN: A watched config serving `CSSFAIL_BEFORE` on a bound port
      // WHEN: The config is edited to a form that decodes but whose stylesheet
      // cannot compile
      // THEN: The watcher notices the change, and the server is still answering on
      // the same port afterwards.
      await expectCssFailureKeepsServerServing()
    }
  )

  test(
    'CLI-START-WATCH-010: should keep serving on the same port when a table change is refused by the migration',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // Three cold `bun run` boots' worth of work: one boot and two
      // restart-class reloads, each running migrations for real.
      test.setTimeout(300_000)
      // GIVEN: A watched config whose `contacts` table has been migrated to
      // `name`, `phone` and `note`, serving `DROP_MID` on the port it bound,
      // with one contact whose `note` holds a value
      // WHEN: That field is removed with no `allowDestructive: true` — a
      // `tables` change the migration refuses, since a record fills the column
      // THEN: The listener is never torn down for that save, the port answers
      // 200 with the previous configuration, `X-Sovrium-Config` still carries
      // the previous hash, and the refusal names `allowDestructive`.
      await expectRefusedMigrationKeepsServerServing()
    }
  )

  test(
    'CLI-START-WATCH-011: should reload when a failed save is undone by restoring the previous bytes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: A watched config serving `REVERT_BEFORE`, saved once into a form
      // `AppSchema` refuses, so the reload failed and was reported
      // WHEN: The file is restored to the exact bytes it had before that save
      // THEN: The watcher announces a second change and completes a reload,
      // and the server still serves `REVERT_BEFORE`.
      await expectRevertAfterFailedReloadToReload()
    }
  )

  test(
    'CLI-START-WATCH-012: should recover the port and report the true outcome when a reload fails after the stop',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: A watched config serving `ENVGATE_BEFORE` and declaring no `env`
      // requirements
      // WHEN: The config declares a required variable nothing sets — an `env`
      // change, refused inside `start()` after the old listener was stopped
      // THEN: The port answers 200 with the previous configuration, and the
      // reported outcome agrees with what happened to the listener.
      await expectPostStopFailureToRecoverAndSaySo()
    }
  )

  test(
    'CLI-START-WATCH-013: should refuse a restart-class reload when the pre-flight cannot read the database',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: A watched config serving `PREFLIGHT_BEFORE` whose SQLite database
      // has been made unopenable to any new handle, the running server keeping
      // the handle it already holds
      // WHEN: A save adds a table — a restart key, so the migration pre-flight
      // runs and cannot get an answer
      // THEN: The reload is refused BEFORE the stop: no `[server] stopped`, the port
      // still serves the previous configuration, and `status.json` reads `phase:
      // "preflight"` / `outcome: "kept"` with a finding naming the database.
      await expectPreflightToRefuseWhenTheDatabaseCannotAnswer()
    }
  )

  test(
    'CLI-START-WATCH-014: should serve a save made while the boot was reading the config, without a further save',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: A watched TypeScript config serving `Spring catalogue` whose
      // evaluation holds the boot for two seconds after its source was read
      // WHEN: The config is saved with `Summer catalogue` inside that window
      // THEN: The server ends up serving `Summer catalogue` — at boot or by a reload
      // — with no further save.
      await expectSaveDuringBootReadToBeServed()
    }
  )

  test(
    'CLI-START-WATCH-015: should serve a save made to a linked TypeScript module while the boot was reading the config, without a further save',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: A watched TypeScript root importing ./pages.ts, which serves
      // `Spring catalogue` and holds the boot for two seconds after its source
      // was read
      // WHEN: pages.ts is saved with `Summer catalogue` inside that window,
      // the root left untouched
      // THEN: The server ends up serving `Summer catalogue` — at boot or by a reload
      // — with no further save.
      await expectLinkedSaveDuringBootReadToBeServed()
    }
  )

  test(
    'CLI-START-WATCH-016: should refuse a save naming an unknown field type when the config is read, with the sentence validate prints, and keep the previous configuration serving',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startReloadableServer, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: A watched nursery catalogue serving "Spring catalogue", whose
      // plants table holds a name
      const nameOnly = [{ id: 1, name: 'name', type: 'single-line-text' }]
      const server = await startReloadableServer(plantNursery('Spring catalogue', nameOnly), {
        databaseEngine: 'sqlite',
        useStorage: false,
      })
      const withUnknownType = plantNursery('Summer catalogue', [
        ...nameOnly,
        { id: 2, name: 'leaf_colour', type: 'colour-swatch' },
      ])

      // AND (control): `sovrium validate` refuses that config with its sentence
      const path = await createTempConfigFile(JSON.stringify(withUnknownType), 'json')
      try {
        const validated = await captureCliCommand('validate', [path])
        expect(validated.exitCode).toBe(1)
        expect(`${validated.stdout}\n${validated.stderr}`).toContain(UNKNOWN_FIELD_TYPE_SENTENCE)
      } finally {
        await cleanupTempConfigFile(path)
      }

      // WHEN: The file is saved with a field of the unknown type "colour-swatch"
      // THEN: The reload is refused with the same sentence, the previous
      // configuration kept and serving
      const refused = await server.expectReloadRefused(withUnknownType, UNKNOWN_FIELD_TYPE_SENTENCE)

      // AND: It was refused when the config was read, before any migration started
      expect(refused.outcome).toBe('kept')
      expect(refused.phase).toBe('load')
      expect(server.output()).not.toContain('SchemaInitializationError')
      const columns = await executeQuery(`SELECT name FROM pragma_table_info('plants')`)
      expect(columns.rows.map((row) => row.name)).not.toContain('leaf_colour')
      expect(await (await fetch(`${server.url}/`)).text()).toContain('Spring catalogue')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) ONE OPTIMIZED test verifying runtime modes work together
  // Covers: env variable loading (inline/remote JSON/YAML) and production pre-compiled CSS;
  // watch-mode hot reload runs in the split below
  // ============================================================================

  test(
    'CLI-STARTING-SERVER-RUNTIME-MODES-REGRESSION: runtime mode workflows function correctly',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // A safety budget, not a target: every step spawns a cold
      // `bun run src/cli/index.ts start`, and under CI worker contention each
      // spawn costs several times its isolated time. The watch-mode steps,
      // which add restart-class reloads, run in the split below.
      test.setTimeout(420_000)

      // ====================
      // Environment Variable Configuration
      // ====================

      await test.step('CLI-START-ENV-001: loads inline JSON from environment variable', async () => {
        const jsonSchema = JSON.stringify({
          name: 'env-json-app',
          description: 'App loaded from inline JSON in environment variable',
        })

        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: jsonSchema,
          PORT: '0',
        })

        expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(result.output).toMatch(/http:\/\/localhost:\d+/)
      })

      await test.step('CLI-START-ENV-002: loads inline YAML from environment variable', async () => {
        const yamlSchema = `
name: env-yaml-app
description: App loaded from inline YAML in environment variable
version: 1.0.0
`

        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: yamlSchema,
          PORT: '0',
        })

        expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        expect(result.output).toMatch(/http:\/\/localhost:\d+/)
      })

      await test.step('CLI-START-ENV-003: loads schema from remote JSON URL', async () => {
        const jsonSchema = JSON.stringify({
          name: 'remote-json-app',
          description: 'App loaded from remote JSON URL',
        })

        const mockServer = await createMockHttpServer(jsonSchema, 'application/json')

        try {
          const result = await captureCliOutputWithEnv({
            APP_SCHEMA: mockServer.url,
            PORT: '0',
          })

          expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        } finally {
          await mockServer.cleanup()
        }
      })

      await test.step('CLI-START-ENV-004: loads schema from remote YAML URL', async () => {
        const yamlSchema = `
name: remote-yaml-app
description: App loaded from remote YAML URL
version: 2.0.0
`

        const mockServer = await createMockHttpServer(yamlSchema, 'application/x-yaml')

        try {
          const result = await captureCliOutputWithEnv({
            APP_SCHEMA: mockServer.url,
            PORT: '0',
          })

          expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        } finally {
          await mockServer.cleanup()
        }
      })

      await test.step('CLI-START-ENV-005: prioritizes file path argument over environment variable', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-regression-'))
        const configPath = join(tempDir, 'priority-test.json')

        await writeFile(
          configPath,
          JSON.stringify({
            name: 'file-config-app',
            description: 'App from file (should be used)',
          })
        )

        try {
          const result = await captureCliOutputWithEnv(
            {
              APP_SCHEMA: JSON.stringify({
                name: 'env-config-app',
                description: 'Should be ignored',
              }),
              PORT: '0',
            },
            [configPath]
          )

          expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
          expect(result.output).toMatch(/Server ready/)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-START-ENV-006: handles invalid JSON with clear error', async () => {
        const invalidJson = '{ "name": "test", "invalid": }'

        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: invalidJson,
          PORT: '0',
        })

        expect(result.output).toContain('Error')
        expect(result.output.toLowerCase()).toMatch(/invalid|parse|json/)
        expect(result.exitCode).not.toBe(0)
      })

      await test.step('CLI-START-ENV-007: handles invalid YAML with clear error', async () => {
        const invalidYaml = `
name: test-app
description: "unclosed quote
version: 1.0.0
`

        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: invalidYaml,
          PORT: '0',
        })

        expect(result.output).toContain('Error')
        expect(result.output.toLowerCase()).toMatch(/invalid|parse|yaml/)
        expect(result.exitCode).not.toBe(0)
      })

      await test.step('CLI-START-ENV-008: handles unreachable URL with clear error', async () => {
        const unreachableUrl = 'http://localhost:99999/nonexistent-schema.json'

        const result = await captureCliOutputWithEnv({
          APP_SCHEMA: unreachableUrl,
          PORT: '0',
        })

        expect(result.output).toContain('Error')
        // The URL is unusable for two compounding reasons, and the boot path
        // surfaces whichever it hits first as a clear, operator-actionable
        // error with a non-zero exit:
        //   - port 99999 is out of the valid TCP range, so `new URL()` rejects
        //     it as `invalid-url`, which the SSRF guard reports as a "Blocked
        //     outbound schema URL … (SSRF guard)" failure BEFORE any network
        //     attempt (the guard's invalid-url branch precedes the
        //     SOVRIUM_ALLOW_PRIVATE_OUTBOUND opt-out, so the opt-out cannot
        //     route around it);
        //   - even a well-formed loopback URL would then fail to connect.
        // Either message satisfies the test's intent ("clear error, non-zero
        // exit"), so the matcher accepts the SSRF-guard `blocked` wording too.
        expect(result.output.toLowerCase()).toMatch(/failed|fetch|connect|network|blocked/)
        expect(result.exitCode).not.toBe(0)
      })

      await test.step('CLI-START-ENV-009: handles non-schema content with clear error', async () => {
        const htmlContent = '<html><body>Not a schema</body></html>'
        const mockServer = await createMockHttpServer(htmlContent, 'text/html')

        try {
          const result = await captureCliOutputWithEnv({
            APP_SCHEMA: mockServer.url,
            PORT: '0',
          })

          expect(result.output).toContain('Error')
          expect(result.output.toLowerCase()).toMatch(/invalid|schema|parse/)
          expect(result.exitCode).not.toBe(0)
        } finally {
          await mockServer.cleanup()
        }
      })

      await test.step('CLI-START-ENV-010: auto-detects JSON format from Content-Type header', async () => {
        const jsonSchema = JSON.stringify({
          name: 'content-type-json-app',
          description: 'Format detected from Content-Type header',
        })

        const mockServer = await createMockHttpServer(jsonSchema, 'application/json')

        try {
          const result = await captureCliOutputWithEnv({
            APP_SCHEMA: mockServer.url,
            PORT: '0',
          })

          expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
          expect(result.output).toContain('Server ready')
        } finally {
          await mockServer.cleanup()
        }
      })

      await test.step('CLI-START-ENV-011: auto-detects YAML format from file extension in URL', async () => {
        const yamlSchema = `
name: extension-yaml-app
description: Format detected from .yaml file extension in URL
version: 3.0.0
`

        const http = await import('node:http')
        const server = http.createServer((req, res) => {
          const url = new URL(req.url || '', `http://${req.headers.host}`)
          if (url.pathname.endsWith('.yaml')) {
            res.writeHead(200, { 'Content-Type': 'text/plain' })
            res.end(yamlSchema)
          } else {
            res.writeHead(404)
            res.end('Not found')
          }
        })

        await new Promise<void>((resolve) => {
          server.listen(0, '127.0.0.1', () => resolve())
        })

        const address = server.address()
        if (!address || typeof address === 'string') {
          throw new Error('Failed to get server address')
        }

        const yamlUrl = `http://127.0.0.1:${address.port}/config.yaml`

        try {
          const result = await captureCliOutputWithEnv({
            APP_SCHEMA: yamlUrl,
            PORT: '0',
          })

          expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
          expect(result.output).toContain('Server ready')
        } finally {
          await new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()))
          })
        }
      })

      await test.step('CLI-START-ENV-012: the query string of an APP_SCHEMA URL never decides the format', async () => {
        const yamlSchema = [
          'name: query-string-yaml-app',
          'description: The path says YAML, the download name in the query says JSON',
          '',
        ].join('\n')
        const mockServer = await createMockHttpServer(yamlSchema, 'binary/octet-stream')
        const schemaUrl = mockServer.url.replace(
          /\/schema$/,
          '/starters/config.yaml?download=config.json'
        )

        try {
          const result = await captureCliOutputWithEnv({
            APP_SCHEMA: schemaUrl,
            PORT: '0',
          })

          expect(result.output).toContain('Server ready')
          expect(result.output).not.toMatch(/Failed to fetch or parse schema/)
        } finally {
          await mockServer.cleanup()
        }
      })

      // ====================
      // Production Mode
      // ====================

      await test.step('CLI-START-PRODUCTION-001: production serves a stylesheet this engine built for this config verbatim, stamp line first', async () => {
        await expectStampedFileServedVerbatim('regression-prod-001')
      })

      await test.step('CLI-START-PRODUCTION-002: missing pre-compiled file falls back to runtime CSS with warning', async () => {
        const tempDirNoCss = await mkdtemp(join(tmpdir(), 'sovrium-regression-no-css-'))
        const missingCssPath = join(tempDirNoCss, 'does-not-exist.css')

        const config = JSON.stringify({
          name: 'regression-no-css',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home' },
              components: [],
            },
          ],
        })
        const configPath = await createTempConfigFile(config, 'json')

        try {
          const { startupOutput } = await captureRuntimeOutput(
            configPath,
            async (url) => {
              const response = await fetch(`${url}/assets/output.css`)
              const css = await response.text()
              expect(css.length).toBeGreaterThan(100)
            },
            {
              env: {
                NODE_ENV: 'production',
                PORT: '0',
                AUTH_SECRET: 'test-secret-for-e2e-testing',
                SOVRIUM_CSS_FILE: missingCssPath,
              },
            }
          )
          expect(startupOutput).toContain('Falling back to runtime compilation')
        } finally {
          await cleanupTempConfigFile(configPath)
          await rm(tempDirNoCss, { recursive: true, force: true })
        }
      })

      await test.step('CLI-START-PRODUCTION-003: development ignores pre-compiled CSS', async () => {
        const config = JSON.stringify({
          name: 'regression-dev',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home' },
              components: [],
            },
          ],
        })
        const configPath = await createTempConfigFile(config, 'json')

        try {
          const server = await startCliWithConfigFile(configPath, { port: 0 })

          try {
            const response = await fetch(`${server.url}/assets/output.css`)
            const css = await response.text()
            expect(css.length).toBeGreaterThan(100)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-PRODUCTION-004: startup log shows "CSS loaded from file" in production', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-regression-prod-004-'))
        // A file `sovrium build` wrote for this config: the one shape the
        // server accepts (an unstamped file is set aside — PRODUCTION-008).
        const app = undesignedApp('log-production-regression')
        const { cssPath: customCssPath } = await buildPrecompiledStylesheet(app, tempDir)
        const configPath = await createTempConfigFile(JSON.stringify(app), 'json')

        try {
          const { startupOutput } = await captureRuntimeOutput(configPath, async () => {}, {
            env: {
              NODE_ENV: 'production',
              PORT: '0',
              AUTH_SECRET: 'test-secret-for-e2e-testing',
              SOVRIUM_CSS_FILE: customCssPath,
            },
          })
          expect(startupOutput).toContain('CSS loaded from file')
        } finally {
          await cleanupTempConfigFile(configPath)
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-START-PRODUCTION-005: startup log shows "CSS compiled" in development', async () => {
        const config = JSON.stringify({
          name: 'log-dev-regression',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home' },
              components: [],
            },
          ],
        })
        const configPath = await createTempConfigFile(config, 'json')

        try {
          const { startupOutput } = await captureRuntimeOutput(configPath, async () => {})
          expect(startupOutput).toContain('CSS compiled')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-PRODUCTION-006: SOVRIUM_CSS_FILE env var overrides path in production', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-regression-prod-006-'))
        // A built, stamped file at a non-default path with a sentinel appended
        // (an unstamped file there would be set aside — PRODUCTION-008).
        const app = undesignedApp('custom-path-regression')
        const built = await buildPrecompiledStylesheet(app, tempDir)
        const customCssPath = built.cssPath
        await writeFile(customCssPath, `${built.css}\n/* CUSTOM_PATH_CSS */ body { color: red; }\n`)
        const configPath = await createTempConfigFile(JSON.stringify(app), 'json')

        try {
          const server = await spawnProductionCli(configPath, { cssFile: customCssPath })

          try {
            const response = await fetch(`${server.url}/assets/output.css`)
            const css = await response.text()
            expect(css).toContain('CUSTOM_PATH_CSS')
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-START-PRODUCTION-007: production serves CSS with correct Content-Type', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-regression-prod-007-'))
        const customCssPath = join(tempDir, 'output.css')
        await writeFile(customCssPath, 'body { margin: 0; }')

        const config = JSON.stringify({
          name: 'content-type-regression',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home' },
              components: [],
            },
          ],
        })
        const configPath = await createTempConfigFile(config, 'json')

        try {
          const server = await spawnProductionCli(configPath, { cssFile: customCssPath })

          try {
            const response = await fetch(`${server.url}/assets/output.css`)
            expect(response.headers.get('content-type')).toContain('text/css')
            expect(response.status).toBe(200)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-START-PRODUCTION-008: an unstamped pre-compiled file is ignored with one warning and compiled afresh', async () => {
        await expectUnstampedFileIgnoredInProduction('regression-prod-008')
      })

      await test.step('CLI-START-PRODUCTION-009: a pre-compiled file stamped by another engine is ignored with one warning', async () => {
        await expectForeignStampIgnored('regression-prod-009')
      })

      await test.step('CLI-START-PRODUCTION-010: a pre-compiled file built for a design the config no longer declares is ignored', async () => {
        await expectDesignMismatchIgnored('regression-prod-010')
      })

      await test.step('CLI-START-PRODUCTION-011: development ignores a stale file named by SOVRIUM_CSS_FILE the same way', async () => {
        await expectStaleFileIgnoredInDevelopment('regression-dev-011')
      })

      await test.step('CLI-START-PRODUCTION-012: a designed app is served from the pre-compiled stylesheet built for it, the console compiles its own without a warning', async () => {
        await expectDesignedBuildServedVerbatim('regression-prod-012')
      })

      await test.step('CLI-START-PRODUCTION-013: build writes the pre-compiled stylesheet inside SOVRIUM_DATA_DIR and production serves it from there', async () => {
        await expectDataDirFileBuiltAndServed('regression-prod-013')
      })

      await test.step('CLI-START-PRODUCTION-014: the console is never served the operator pre-compiled file, even under the generic stamp', async () => {
        await expectConsoleCompiledBesideOperatorFile('regression-prod-014')
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 108 s — as one test it takes 108 s; split, the two halves take 56 s and 42 s
  test(
    'CLI-STARTING-SERVER-RUNTIME-MODES-REGRESSION-3: watch mode reloads a changed config and keeps the port serving through every failed reload',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startReloadableServer, executeQuery }) => {
      // Every watch step boots a `--watch` CLI and drives restart-class reloads
      // through it, each a full cold boot; WATCH-009 also pays a real Tailwind pass.
      test.setTimeout(600_000)

      // ====================
      // Watch Mode
      // ====================

      await test.step('CLI-START-WATCH-001: activates watch mode with --watch flag', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'watch-mode-test',
            description: 'Testing --watch flag',
          }),
          'json'
        )

        try {
          const args = sovriumArgv(['start', configPath, '--watch'])
          const serverProcess = spawn(...args, {
            stdio: 'pipe',
            env: {
              ...process.env,
              PORT: '0',
              ...(await privateRunDirs()),
              ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
                SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
              }),
            },
          })

          const output = await new Promise<string>((resolve) => {
            const outputBuffer: string[] = []
            const handleOutput = (data: Buffer) => {
              const text = data.toString()
              outputBuffer.push(text)
              if (text.includes('[watch] Watching')) {
                serverProcess.kill()
                resolve(outputBuffer.join(''))
              }
            }

            serverProcess.stdout?.on('data', handleOutput)
            serverProcess.stderr?.on('data', handleOutput)

            setTimeout(() => {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }, 5000)
          })

          expect(output).toContain('[watch] Watching')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-002: activates watch mode with -w short flag', async () => {
        const configPath = await createTempConfigFile(
          `
name: watch-short-flag-test
description: Testing -w flag
`,
          'yaml'
        )

        try {
          const args = sovriumArgv(['start', configPath, '-w'])
          const serverProcess = spawn(...args, {
            stdio: 'pipe',
            env: {
              ...process.env,
              PORT: '0',
              ...(await privateRunDirs()),
              ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
                SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
              }),
            },
          })

          const output = await new Promise<string>((resolve) => {
            const outputBuffer: string[] = []
            const handleOutput = (data: Buffer) => {
              const text = data.toString()
              outputBuffer.push(text)
              if (text.includes('[watch] Watching')) {
                serverProcess.kill()
                resolve(outputBuffer.join(''))
              }
            }

            serverProcess.stdout?.on('data', handleOutput)
            serverProcess.stderr?.on('data', handleOutput)

            setTimeout(() => {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }, 5000)
          })

          expect(output).toContain('[watch] Watching')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-003: reloads server when JSON config changes', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'original-app-name',
            description: 'Original description',
          }),
          'json'
        )

        try {
          const args = sovriumArgv(['start', configPath, '--watch'])
          const serverProcess = spawn(...args, {
            stdio: 'pipe',
            env: {
              ...process.env,
              PORT: '0',
              ...(await privateRunDirs()),
              ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
                SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
              }),
            },
          })

          const reloadOutput = await new Promise<string>((resolve) => {
            const outputBuffer: string[] = []
            let watchMessageSeen = false

            const handleOutput = (data: Buffer) => {
              const text = data.toString()
              outputBuffer.push(text)

              if (!watchMessageSeen && text.includes('[watch] Watching')) {
                watchMessageSeen = true
                setTimeout(async () => {
                  await writeFile(
                    configPath,
                    JSON.stringify({
                      name: 'updated-app-name',
                      description: 'Updated description',
                    }),
                    'utf-8'
                  )
                }, 500)
              }

              if (watchMessageSeen && text.includes('[watch] Server reloaded')) {
                serverProcess.kill()
                resolve(outputBuffer.join(''))
              }
            }

            serverProcess.stdout?.on('data', handleOutput)
            serverProcess.stderr?.on('data', handleOutput)

            setTimeout(() => {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }, 10_000)
          })

          expect(reloadOutput).toContain('[watch] Config changed — reloading…')
          expect(reloadOutput).toContain('[watch] Server reloaded')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-004: reloads server when YAML config changes', async () => {
        const configPath = await createTempConfigFile(
          `
name: original-yaml-app
description: Original YAML description
`,
          'yaml'
        )

        try {
          const args = sovriumArgv(['start', configPath, '--watch'])
          const serverProcess = spawn(...args, {
            stdio: 'pipe',
            env: {
              ...process.env,
              PORT: '0',
              ...(await privateRunDirs()),
              ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
                SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
              }),
            },
          })

          const reloadOutput = await new Promise<string>((resolve) => {
            const outputBuffer: string[] = []
            let watchMessageSeen = false

            const handleOutput = (data: Buffer) => {
              const text = data.toString()
              outputBuffer.push(text)

              if (!watchMessageSeen && text.includes('[watch] Watching')) {
                watchMessageSeen = true
                setTimeout(async () => {
                  await writeFile(
                    configPath,
                    `
name: updated-yaml-app
description: Updated YAML description
version: 2.0.0
`,
                    'utf-8'
                  )
                }, 500)
              }

              if (watchMessageSeen && text.includes('[watch] Server reloaded')) {
                serverProcess.kill()
                resolve(outputBuffer.join(''))
              }
            }

            serverProcess.stdout?.on('data', handleOutput)
            serverProcess.stderr?.on('data', handleOutput)

            setTimeout(() => {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }, 10_000)
          })

          expect(reloadOutput).toContain('[watch] Config changed — reloading…')
          expect(reloadOutput).toContain('[watch] Server reloaded')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-005: keeps old server running when config is invalid', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'stable-app',
            description: 'Stable configuration',
          }),
          'json'
        )

        try {
          const args = sovriumArgv(['start', configPath, '--watch'])
          const serverProcess = spawn(...args, {
            stdio: 'pipe',
            env: {
              ...process.env,
              PORT: '0',
              ...(await privateRunDirs()),
              ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
                SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
              }),
            },
          })

          const errorOutput = await new Promise<string>((resolve) => {
            const outputBuffer: string[] = []
            let watchMessageSeen = false

            const handleOutput = (data: Buffer) => {
              const text = data.toString()
              outputBuffer.push(text)

              if (!watchMessageSeen && text.includes('[watch] Watching')) {
                watchMessageSeen = true
                setTimeout(async () => {
                  await writeFile(
                    configPath,
                    `{
  "name": "broken-app",
  "description": "Missing closing brace"
`,
                    'utf-8'
                  )
                }, 500)
              }

              if (watchMessageSeen && text.includes('[watch] Reload failed')) {
                setTimeout(() => {
                  serverProcess.kill()
                  resolve(outputBuffer.join(''))
                }, 500)
              }
            }

            serverProcess.stdout?.on('data', handleOutput)
            serverProcess.stderr?.on('data', handleOutput)

            setTimeout(() => {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }, 10_000)
          })

          expect(errorOutput).toContain('[watch] Config changed — reloading…')
          expect(errorOutput).toContain('[watch] Reload failed')
          expect(errorOutput).not.toContain('[watch] Server reloaded')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-006: displays watch status messages in correct sequence', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'message-test-app',
            description: 'Testing watch messages',
          }),
          'json'
        )

        try {
          const args = sovriumArgv(['start', configPath, '--watch'])
          const serverProcess = spawn(...args, {
            stdio: 'pipe',
            env: {
              ...process.env,
              PORT: '0',
              ...(await privateRunDirs()),
              ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
                SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
              }),
            },
          })

          const output = await new Promise<string>((resolve) => {
            const outputBuffer: string[] = []
            let watchMessageSeen = false

            const handleOutput = (data: Buffer) => {
              const text = data.toString()
              outputBuffer.push(text)

              if (!watchMessageSeen && text.includes('[watch] Watching')) {
                watchMessageSeen = true
                setTimeout(async () => {
                  await writeFile(
                    configPath,
                    JSON.stringify({
                      name: 'updated-message-test',
                      description: 'Updated for message test',
                    }),
                    'utf-8'
                  )
                }, 500)
              }

              if (watchMessageSeen && text.includes('[watch] Server reloaded')) {
                serverProcess.kill()
                resolve(outputBuffer.join(''))
              }
            }

            serverProcess.stdout?.on('data', handleOutput)
            serverProcess.stderr?.on('data', handleOutput)

            setTimeout(() => {
              serverProcess.kill()
              resolve(outputBuffer.join(''))
            }, 10_000)
          })

          expect(output).toContain('[watch] Watching')
          expect(output).toContain('[watch] Config changed — reloading…')
          expect(output).toContain('[watch] Server reloaded')

          const watchIndex = output.indexOf('[watch] Watching')
          const changeIndex = output.indexOf('[watch] Config changed')
          const successIndex = output.indexOf('[watch] Server reloaded')

          expect(watchIndex).toBeLessThan(changeIndex)
          expect(changeIndex).toBeLessThan(successIndex)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-007: does not activate watch mode without flag', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'no-watch-test',
            description: 'Testing without watch flag',
          }),
          'json'
        )

        try {
          const result = await captureCliOutput(configPath, { env: { PORT: '0' } })

          expect(result.output).not.toContain('Watch mode: enabled')
          expect(result.output).not.toContain('[watch] Watching')
          expect(result.output).toMatch(/Sovrium v\d+\.\d+\.\d+/)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-START-WATCH-008: a metadata edit swaps in place with a one-line summary, not the banner', async () => {
        await expectShortReloadBanner()
      })

      await test.step('CLI-START-WATCH-009: a config whose CSS fails to compile keeps the port serving', async () => {
        await expectCssFailureKeepsServerServing()
      })

      await test.step('CLI-START-WATCH-010: a table change the migration refuses keeps the port serving', async () => {
        await expectRefusedMigrationKeepsServerServing()
      })

      await test.step('CLI-START-WATCH-011: undoing a failed save reloads', async () => {
        await expectRevertAfterFailedReloadToReload()
      })

      await test.step('CLI-START-WATCH-012: a post-stop failure recovers the port and reports it truthfully', async () => {
        await expectPostStopFailureToRecoverAndSaySo()
      })

      {
        await test.step('CLI-STARTING-SERVER-RUNTIME-MODES-REGRESSION-2: an unanswerable pre-flight refuses instead of costing the operator their port — CLI-START-WATCH-013: a pre-flight that cannot read the database refuses before the stop', async () => {
          await expectPreflightToRefuseWhenTheDatabaseCannotAnswer()
        })
      }

      await test.step('CLI-START-WATCH-014: a save made while the boot was reading the config is served without a further save', async () => {
        await expectSaveDuringBootReadToBeServed()
      })

      await test.step('CLI-START-WATCH-015: a save made to a linked module while the boot was reading the config is served without a further save', async () => {
        await expectLinkedSaveDuringBootReadToBeServed()
      })

      await test.step('CLI-START-WATCH-016: a save naming an unknown field type is refused when read, with the sentence validate prints, and the previous configuration keeps serving', async () => {
        const nameOnly = [{ id: 1, name: 'name', type: 'single-line-text' }]
        const server = await startReloadableServer(plantNursery('Spring catalogue', nameOnly), {
          databaseEngine: 'sqlite',
          useStorage: false,
        })
        const withUnknownType = plantNursery('Summer catalogue', [
          ...nameOnly,
          { id: 2, name: 'leaf_colour', type: 'colour-swatch' },
        ])
        const path = await createTempConfigFile(JSON.stringify(withUnknownType), 'json')
        try {
          const validated = await captureCliCommand('validate', [path])
          expect(validated.exitCode).toBe(1)
          expect(`${validated.stdout}\n${validated.stderr}`).toContain(UNKNOWN_FIELD_TYPE_SENTENCE)
        } finally {
          await cleanupTempConfigFile(path)
        }
        const refused = await server.expectReloadRefused(
          withUnknownType,
          UNKNOWN_FIELD_TYPE_SENTENCE
        )
        expect(refused.outcome).toBe('kept')
        expect(refused.phase).toBe('load')
        expect(server.output()).not.toContain('SchemaInitializationError')
        const columns = await executeQuery(`SELECT name FROM pragma_table_info('plants')`)
        expect(columns.rows.map((row) => row.name)).not.toContain('leaf_colour')
        expect(await (await fetch(`${server.url}/`)).text()).toContain('Spring catalogue')
      })
    }
  )
})
