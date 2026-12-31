/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, spawnProductionCli, TEST_ENCRYPTION_KEY } from '@/specs/fixtures'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for CLI Server Logging — Development Journal Format
 *
 * Source: src/infrastructure/logging/cli-output.ts,
 *         src/cli/commands/start.ts,
 *         src/cli/commands/reload-server.ts,
 *         src/infrastructure/telemetry/observability-runtime.ts,
 *         src/infrastructure/server/server.ts
 * User Story: US-CLI-SERVER-LOGGING-JOURNAL (docs/user-stories/as-developer/cli/server-logging.md)
 *
 * Everything a `sovrium start --watch` session prints AFTER the banner closes is
 * one stream, and this file pins its grammar:
 *
 *   HH:MM:SS [tag] Sentence
 *
 * flush left (terminal-language T12 — indentation is a property of the BANNER), lowercase
 * bracketed source tag (T34), no glyphs (T11), `formatDuration` for every duration (T27), severity
 * as the word `Warning:` / `Error:` on stderr (T3), and **zero** blank lines between entries.
 * Exactly one blank separates the banner's `→` locator from the first journal line, and that one
 * belongs to the banner (T13).
 *
 * THE HARNESS keeps a live `--watch` session across at least two saves. `captureStartupOutput` in
 * `startup-output-banner.spec.ts` kills the child the moment `http://localhost:` appears, which is
 * the instant *before* the journal exists. It is modelled on `bootWatcher` in
 * `specs/cli/starting-server/watch-dev-experience.spec.ts`.
 *
 * WHY THE ASSERTIONS READ THE WHOLE BUFFER. Blank-line adjacency and margin are properties BETWEEN
 * lines produced by two different emitters (`start.ts`'s raw `console.log` and the Effect logger
 * sink). No per-literal lint can see them, so the oracle has to be the rendered document.
 */

/** A journal line: clock, optional severity word, lowercase tag, sentence. */
const JOURNAL_LINE = /^\d{2}:\d{2}:\d{2} (?:Warning: |Error: )?\[[a-z][a-z-]*\] \S/

/**
 * A `[watch]` journal entry, with the severity word — when present — BETWEEN
 * the clock and the tag.
 *
 * The `\S` is load-bearing and is what makes a multi-line report's continuation
 * rows flush left too: `formatConfigRejection`'s detail block is indented
 * prose, and re-emitting it verbatim after the tag would carry that indent into
 * the journal. T12 puts indentation in the BANNER; a journal entry starts at
 * its sentence, whichever line of a report it came from.
 */
const WATCH_ENTRY = /^\d{2}:\d{2}:\d{2} (?:Error: )?\[watch\] \S/

/** The severity-carrying HEAD of a multi-line report: the word before the tag. */
const WATCH_ERROR_HEAD = /^\d{2}:\d{2}:\d{2} Error: \[watch\] /

/**
 * The first sentence of `formatConfigRejection` (`src/domain/errors/config-rejected.ts`).
 *
 * Matched as a fragment rather than the whole line: the line's SHAPE is what
 * `-011` judges, so pinning its bytes here would make the positive control fail
 * for the same reason as the assertions it exists to protect.
 */
const REFUSAL_HEADLINE = 'Sovrium refused this configuration'

/** The banner's locator row. Everything after it is journal. */
const LOCATOR = '→ http://localhost:'

/**
 * The port a `sovrium start` banner says it bound, or `null` before one is
 * printed.
 *
 * A session with no port of its own boots on `PORT=0` and reads its port back
 * from this line. Reserving a "free" port up front — bind 0, read it, close,
 * hand the number to a CLI that binds later — is a time-of-check/time-of-use
 * race: under a loaded sweep another worker takes the port in the gap, and since
 * a `PORT` set on purpose refuses a busy port, the boot dies with "Port N is in
 * use; refusing to start". `PORT=0` cannot lose that race, and the port the CLI
 * announces is the one it holds on the interface `localhost` reaches.
 */
function boundPortIn(text: string): number | null {
  const port = text.match(/http:\/\/[^:\s]+:(\d+)/)?.[1]
  return port === undefined ? null : Number(port)
}

/** The port a boot with no `PORT` binds. */
const DEFAULT_PORT = 3000

/**
 * The environment of a boot with no `PORT` and nothing saying it is supervised
 * — the only boot that still falls back to an OS-assigned port when its port is
 * busy. A `PORT` set on purpose, `SOVRIUM_STRICT_PORT` or systemd's
 * `INVOCATION_ID` make a busy port refuse instead, so each is blanked: the
 * Playwright worker may inherit `INVOCATION_ID` from a runner started by
 * systemd.
 */
const UNSUPERVISED_DEFAULT_PORT_ENV = { PORT: '', SOVRIUM_STRICT_PORT: '', INVOCATION_ID: '' }

/**
 * Hold the DEFAULT port for the length of one session, waiting for it if a
 * sibling test holds it. The fallback is only reachable on the default port,
 * and every test that needs it shares that one port: holding it outright —
 * rather than treating "someone else holds it" as busy enough — is what stops a
 * sibling from releasing it while this session is still booting.
 */
async function occupyDefaultPort(): Promise<() => Promise<void>> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const release = await occupyPort(DEFAULT_PORT, { all: true })
    if (release !== undefined) return release
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  // Somebody else has held it all along: busy either way.
  return occupyPort(DEFAULT_PORT)
}

/**
 * Hold a port so the CLI's next bind hits EADDRINUSE — the only reliable way to
 * reach the fallback path that `CLI-LOG-JOURNAL-008` and `-010` exist to judge.
 *
 * BOTH loopback families, and that is not belt-and-braces. `createServer` binds
 * the config's `hostname`, which defaults to the literal `localhost`, and
 * `localhost` resolves to `::1` on some machines and `127.0.0.1` on others. A
 * blocker on one family lets the CLI bind the other and start cleanly on the
 * "occupied" port. macOS defaults `net.inet6.ip6.v6only=1`, so `::` does not
 * cover IPv4 there and a single all-interfaces listener does not close the gap
 * either.
 */
async function occupyPort(port: number): Promise<() => Promise<void>>
async function occupyPort(
  port: number,
  options: { readonly all: true }
): Promise<(() => Promise<void>) | undefined>
async function occupyPort(
  port: number,
  options?: { readonly all: true }
): Promise<(() => Promise<void>) | undefined> {
  // `'absent'` when the address does not exist here (no IPv6): nothing to hold or to take.
  const bind = (host: string): Promise<Server | 'absent' | undefined> =>
    new Promise((resolve) => {
      const blocker = createServer()
      blocker.on('error', (error: NodeJS.ErrnoException) =>
        resolve(error.code === 'EADDRNOTAVAIL' ? 'absent' : undefined)
      )
      blocker.listen(port, host, () => resolve(blocker))
    })
  const outcomes = await Promise.all([bind('127.0.0.1'), bind('::1')])
  const held = outcomes.filter((outcome): outcome is Server => typeof outcome === 'object')
  const release = async (): Promise<void> => {
    await Promise.all(
      held.map((server) => new Promise<void>((resolve) => server.close(() => resolve())))
    )
  }
  if (options?.all === true && outcomes.includes(undefined)) {
    await release()
    return undefined
  }
  return release
}

/**
 * The environment a DEVELOPER actually has: `NODE_ENV` genuinely unset, and no
 * `FORCE_COLOR`.
 *
 * Both are stripped explicitly rather than merely "not set", because the
 * Playwright worker inherits whatever the shell exported and `{ ...process.env }`
 * would carry them straight into the child.
 *
 * `NODE_ENV=production` would turn the dev-shape assertions into a silent test of
 * the production branch. `FORCE_COLOR` is subtler: Playwright sets it for its own
 * reporter, and Bun's `console.error` — which is what `Console.error` and
 * therefore every stderr journal entry lands on — then wraps its whole write in
 * `ESC[0m ESC[31m … ESC[0m`. The escape lands BEFORE the clock, so
 * `^\d{2}:\d{2}:\d{2}` stops matching and a correctly formatted entry reads as a
 * malformed one. That is the harness colouring its own capture, not the CLI
 * breaking its grammar.
 *
 * Stripping is deliberate rather than tolerating the escapes and filtering them
 * out at the assertion: a filter would also swallow an escape our own code
 * emitted, and T35 #3 bans those outright.
 */
function devEnv(extra: Record<string, string>): Record<string, string> {
  const { NODE_ENV: _dropped, FORCE_COLOR: _uncoloured, ...rest } = process.env
  return {
    ...(rest as Record<string, string>),
    AUTH_SECRET: 'test-secret-for-e2e-testing-32chars',
    SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
      SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
    }),
    ...extra,
  }
}

interface JournalSession {
  /** Everything the child wrote, both streams merged in arrival order. */
  readonly output: () => string
  /** Only stderr — the routing half of the severity contract (T3). */
  readonly stderr: () => string
  readonly port: number
  readonly cleanup: () => Promise<void>
}

/**
 * Boot `sovrium start --watch` and hold it open.
 *
 * Resolves once the watcher announces itself, so a caller can save immediately
 * and know the watch loop was listening. Rejects — loudly, with the captured
 * output — when the CLI exits first, so a boot failure never masquerades as a
 * grammar violation.
 */
async function bootJournalSession(
  configPath: string,
  options?: { readonly port?: number; readonly env?: Record<string, string> }
): Promise<JournalSession> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-'))
  const child = spawn(...sovriumArgv(['start', configPath, '--watch']), {
    stdio: 'pipe',
    env: devEnv({
      PORT: String(options?.port ?? 0),
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      ...options?.env,
    }),
  })

  const merged: string[] = []
  const errOnly: string[] = []
  child.stdout?.on('data', (data: Buffer) => merged.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => {
    // Two sinks, one chunk: `merged` preserves arrival order across both
    // streams (what the operator sees), `errOnly` records the ROUTING, which
    // is half of the severity contract (T3) and unreadable from a merge.
    const text = data.toString()
    merged.push(text)
    errOnly.push(text)
  })

  const cleanup = async (): Promise<void> => {
    child.kill()
    await Promise.all([
      rm(lockDir, { recursive: true, force: true }),
      rm(dataDir, { recursive: true, force: true }),
    ]).catch(() => {})
  }

  try {
    const port = await new Promise<number>((resolve, reject) => {
      const poll = setInterval(() => {
        const text = merged.join('')
        const bound = options?.port ?? boundPortIn(text)
        if (bound !== null && text.includes('[watch] Watching')) {
          clearInterval(poll)
          resolve(bound)
        }
      }, 50)
      child.on('exit', (code) => {
        clearInterval(poll)
        reject(new Error(`CLI exited (${code}) before the watcher was ready:\n${merged.join('')}`))
      })
      setTimeout(() => {
        clearInterval(poll)
        reject(new Error(`Watcher not ready after 60s:\n${merged.join('')}`))
      }, 60_000).unref()
    })
    return { output: () => merged.join(''), stderr: () => errOnly.join(''), port, cleanup }
  } catch (error) {
    await cleanup()
    throw error
  }
}

/**
 * Wait until stderr GROWN PAST `offset` contains `needle`, or give up.
 *
 * Offset-based rather than whole-buffer, because `-011` judges "every line this
 * save emitted" and a boot is entitled to have written to stderr already. The
 * slice is the save's own contribution and nothing else.
 */
async function waitForStderrSince(
  session: JournalSession,
  offset: number,
  needle: string,
  deadlineMs: number
): Promise<boolean> {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    if (session.stderr().slice(offset).includes(needle)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

/**
 * Split a stderr slice into lines, keeping the blanks.
 *
 * `journalLines` filters blanks away because its callers ask about the entries;
 * `-011` asks whether any blank exists AT ALL, so filtering here would delete
 * the evidence. Only the final empty fragment left by a trailing newline is
 * dropped — it is punctuation, not a line.
 */
function stderrLines(tail: string): readonly string[] {
  const lines = tail.split('\n')
  return lines.at(-1) === '' ? lines.slice(0, -1) : lines
}

/** Wait until `needle` has appeared `count` times, or give up. */
async function waitForCount(
  session: JournalSession,
  needle: string,
  count: number,
  deadlineMs: number
): Promise<boolean> {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    if (session.output().split(needle).length - 1 >= count) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

/** A minimal page-serving config — no auth, so nothing prints a bootstrap banner. */
const pageApp = (name: string, text: string): string =>
  JSON.stringify({
    name,
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: text }] }],
  })

/** The same app plus a table — a structural key, so a save takes the RESTART path. */
const pageAndTableApp = (name: string, text: string, field: string): string =>
  JSON.stringify({
    name,
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: text }] }],
    tables: [
      {
        name: 'contacts',
        fields: [{ name: field, type: 'single-line-text' }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  })

/**
 * The same app with `meta.title` given a NUMBER — a wrong type, not a typo.
 *
 * A wrong type rather than malformed JSON, because the two take different
 * paths: a syntax error fails in `loadSchemaGraphForReload` and surfaces as a
 * runtime error, while a well-formed config the decoder refuses reaches
 * `ConfigRejectedError` and `formatConfigRejection` — the five-line block this
 * criterion exists to split. It is also the mistake a `--watch` operator
 * actually makes, since an editor will not usually let them save broken JSON.
 *
 * `meta.title` specifically because its refusal is DETERMINISTIC and short:
 * `Expected string, got 42` plus its `at […]` locator. A refusal whose own text
 * contained the word `Error:` would make the "exactly once" assertion below
 * measure the fixture instead of the format.
 */
const brokenMetaTitleApp = (name: string): string =>
  JSON.stringify({
    name,
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { title: 42 },
        components: [{ type: 'text', content: 'JOURNAL_REFUSED' }],
      },
    ],
  })

/**
 * Give the file watcher a moment to attach before the first save.
 *
 * `[watch] Watching …` is printed as the watcher is being installed, not after —
 * so a write issued in the same millisecond can land before any listener exists
 * and be silently missed. The neighbouring `runtime-modes.spec.ts` waits 500 ms
 * after the same marker for the same reason.
 */
const settleWatcher = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 750))

/**
 * Boot a watcher, make two content-only saves, and return the whole session
 * output once both reloads have been reported.
 *
 * Two saves rather than one because the property under test is an ADJACENCY:
 * the first save's trailing newline meets the second save's leading newline.
 * One save cannot express it.
 */
async function bootAndSaveTwice(appName: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageApp(appName, 'JOURNAL_ONE'), 'utf-8')
  try {
    const session = await bootJournalSession(configPath)
    try {
      await settleWatcher()
      await writeFile(configPath, pageApp(appName, 'JOURNAL_TWO'), 'utf-8')
      expect(
        await waitForCount(session, '[watch] Server reloaded', 1, 60_000),
        `the watcher never reported the first reload:\n${session.output()}`
      ).toBe(true)

      await writeFile(configPath, pageApp(appName, 'JOURNAL_THREE'), 'utf-8')
      expect(
        await waitForCount(session, '[watch] Server reloaded', 2, 60_000),
        `the watcher never reported the second reload:\n${session.output()}`
      ).toBe(true)

      // Settle so a line printed just after the second summary still lands in the
      // buffer rather than being cut off by the kill below — a truncated tail would
      // hide exactly the trailing blank this file looks for.
      await new Promise((resolve) => setTimeout(resolve, 1000))
      return session.output()
    } finally {
      await session.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * A page-serving app whose one auth strategy is email/password.
 *
 * `auth` is what puts a live outgoing-email path in the process: with it,
 * `POST /api/auth/request-password-reset` composes a real message and hands it
 * to the email service — the exact call the developer journal has to narrate
 * when there is no SMTP transport to hand it to.
 */
const emailAuthApp = (name: string): string =>
  JSON.stringify({
    name,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: 'JOURNAL_EMAIL' }] }],
  })

/**
 * The admin seeded from the environment, and therefore the one address a reset
 * can be requested for.
 *
 * `bootstrapAdmin` provisions this user during boot when `AUTH_ADMIN_EMAIL` /
 * `AUTH_ADMIN_PASSWORD` are set, so no sign-up round-trip is needed before the
 * request — and a fresh `SOVRIUM_DATA_DIR` per session (both harnesses below
 * allocate one) keeps the bootstrap from short-circuiting on a pre-existing user.
 */
const JOURNAL_ADMIN_EMAIL = 'journal-admin@example.com'
const JOURNAL_ADMIN_PASSWORD = 'correct-horse-battery-staple'

/**
 * The journal row carrying the reset URL — the one part of a dropped message
 * that cannot be reconstructed from anything else in the terminal.
 *
 * Hoisted to module scope DELIBERATELY, and it must stay hoisted. Inlined at
 * its call site the literal read `lines.find((line) => /Link: …\d+\//.test(line))`,
 * where `check-progress.ts`'s spec parser mis-reads it twice over: `=>` is not
 * one of the characters it accepts before a regex literal, so the literal is
 * never entered as a regex, and the closing `\//` is then seen as the start of
 * a `//` comment. The rest of the line — `.test(line))` — is swallowed, the
 * test's parentheses never re-balance, its body is extracted as the empty
 * string, and the `{ tag: [...] }` that is plainly there is reported as
 * `MISSING_TAG` (a Tier 2 hard error). After `=` the parser does enter the
 * regex, and the escapes are consumed correctly.
 */
const EMAIL_LINK_LINE = /Link: http:\/\/localhost:\d+\//

/** The env every email-journal harness needs: an admin to reset, and no transport. */
const emailJournalEnv = {
  SMTP_HOST: '',
  AUTH_ADMIN_EMAIL: JOURNAL_ADMIN_EMAIL,
  AUTH_ADMIN_PASSWORD: JOURNAL_ADMIN_PASSWORD,
  AUTH_ADMIN_NAME: 'Journal Admin',
} as const

/**
 * Ask for a password reset and confirm the endpoint answered.
 *
 * The 200 is a LIVENESS check and nothing more: the route is deliberately
 * enumeration-safe and answers 200 whether or not the address exists, so it
 * cannot stand as evidence that a message was composed. The evidence is what
 * lands in the output, which is what the two criteria below read.
 */
async function requestPasswordReset(
  baseUrl: string,
  failureContext: () => string,
  origin?: string
): Promise<void> {
  const response = await fetch(`${baseUrl}/api/auth/request-password-reset`, {
    method: 'POST',
    // A server whose public origin is not loopback checks the `Origin` of every
    // auth write, so a request made on its behalf names that origin.
    headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) },
    body: JSON.stringify({ email: JOURNAL_ADMIN_EMAIL }),
  })
  expect(response.status, `the reset endpoint did not answer 200:\n${failureContext()}`).toBe(200)
}

/** Poll a growing buffer for `needle`, or give up. Returns whether it arrived. */
async function waitForText(
  read: () => string,
  needle: string,
  deadlineMs: number
): Promise<boolean> {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    if (read().includes(needle)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

/**
 * Boot a development watch session for an email/password app with no SMTP,
 * request one password reset, and return everything the session printed.
 */
async function captureEmailJournal(appName: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, emailAuthApp(appName), 'utf-8')
  try {
    const session = await bootJournalSession(configPath, { env: { ...emailJournalEnv } })
    try {
      await requestPasswordReset(`http://localhost:${session.port}`, session.output)
      await waitForText(session.output, 'Subject:', 15_000)
      // Settle so a row printed just after the one we waited on still lands in
      // the buffer — the link rows follow the subject, and a truncated tail
      // would hide exactly the half this criterion is about.
      await new Promise((resolve) => setTimeout(resolve, 1000))
      return session.output()
    } finally {
      await session.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The same request against a PRODUCTION boot, returning everything printed
 * after the server was listening.
 *
 * No `--watch`: production has no journal. The listeners are attached once the
 * fixture resolves, which is safe here because the notice under test is
 * provoked by the request that follows — nothing of interest precedes it.
 *
 * `env` overrides the production defaults: CLI-LOG-JOURNAL-014..016 clear
 * `NODE_ENV` and describe the deployment through `BASE_URL`,
 * `TRUSTED_PROXY_HOPS` or `SOVRIUM_ALLOW_INSECURE` instead, because the
 * binary and the container image never set `NODE_ENV` at all.
 */
async function captureProductionEmailNotice(
  appName: string,
  env: Readonly<Record<string, string>> = {}
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, emailAuthApp(appName), 'utf-8')
  const publicOrigin = env['BASE_URL'] ? new URL(env['BASE_URL']).origin : undefined
  try {
    const server = await spawnProductionCli(configPath, {
      env: { ...emailJournalEnv, ...env },
      ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
        cssFile: process.env.TEST_PRECOMPILED_CSS_PATH,
      }),
    })
    const chunks: string[] = []
    const read = (): string => chunks.join('')
    server.serverProcess.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
    server.serverProcess.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))
    try {
      await requestPasswordReset(server.url, read, publicOrigin)
      await waitForText(read, 'skipped sending to', 15_000)
      await new Promise((resolve) => setTimeout(resolve, 1000))
      return read()
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Any trace of the reset link a password-reset email carries. */
const RESET_LINK_TRACE = /reset-password|token=/

/** Any printed `Link:` row of the development dump. */
const DUMP_LINK_ROW = /Link: http/

/**
 * The shape an undeliverable message must take on any deployment that is not
 * strictly local: ONE notice naming the recipient and the subject, the
 * variables that would deliver it, and nothing of the message itself.
 *
 * Shared by CLI-LOG-JOURNAL-014..016, which differ only in what makes the
 * deployment reachable from elsewhere.
 */
function expectOneLineNoticeWithoutLinks(output: string, deployment: string): void {
  // THEN: the notice is there — the positive control that keeps the absence
  // assertions below from passing on a request that composed nothing.
  const notice = output.split('\n').find((line) => line.includes('skipped sending to'))
  expect(notice, `${deployment}: the one-line notice never appeared:\n${output}`).toBeDefined()

  // AND: it names who the message was for, what it was about, and how to
  // deliver it — the operator learns everything except the message itself.
  expect(notice ?? '').toContain(`"${JOURNAL_ADMIN_EMAIL}"`)
  expect(notice ?? '').toContain('with subject "')
  expect(notice ?? '', `${deployment}: the notice must name SMTP_HOST`).toContain('SMTP_HOST')

  // AND: no row of the development dump follows, and the reset link appears
  // nowhere — a reset link is a bearer credential, and this log is read by
  // whoever can read the host's logs.
  expect(output, `${deployment}: a Link: row was printed:\n${output}`).not.toMatch(DUMP_LINK_ROW)
  expect(output, `${deployment}: the reset link reached the log:\n${output}`).not.toMatch(
    RESET_LINK_TRACE
  )
  expect(output).not.toContain('Subject:')
  expect(output).not.toContain(`To: ${JOURNAL_ADMIN_EMAIL}`)
}

/** What one refused save produced, sliced to that save alone. */
interface RefusedSave {
  /** Everything the save wrote to stderr, verbatim. */
  readonly tail: string
  /** That slice as lines, blanks INCLUDED. */
  readonly lines: readonly string[]
  /** `'200'`, or a description of why the old server did not answer. */
  readonly stillServing: string
  /** The whole session, for failure messages. */
  readonly session: string
}

/**
 * Boot a watcher and make ONE save the decoder must refuse.
 *
 * Returns the stderr slice that save produced. The slice is taken from the
 * length stderr had before the write, so a boot-time warning — a port retry, a
 * graph-collection notice — can never be mistaken for part of the refusal.
 *
 * The `/` request is issued while the session is still up, because it is the
 * point of the whole path: `reloadServer` decodes BEFORE it touches the running
 * listener, so a refused save must cost the operator nothing but the message.
 */
async function saveARefusedConfig(appName: string): Promise<RefusedSave> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageApp(appName, 'REFUSAL_BEFORE'), 'utf-8')
  try {
    const session = await bootJournalSession(configPath)
    try {
      await settleWatcher()
      const before = session.stderr().length

      await writeFile(configPath, brokenMetaTitleApp(appName), 'utf-8')
      expect(
        await waitForStderrSince(session, before, REFUSAL_HEADLINE, 60_000),
        `the watcher never refused the invalid config, so there is no report to judge:\n${session.output()}`
      ).toBe(true)

      // Settle so the tail of the report is in the buffer. Reading mid-chunk
      // would split a line and manufacture exactly the malformed entry this
      // criterion hunts.
      await new Promise((resolve) => setTimeout(resolve, 1000))

      const stillServing = await fetch(`http://localhost:${session.port}/`)
        .then((response) => String(response.status))
        .catch((error: unknown) => `the request failed: ${String(error)}`)

      const tail = session.stderr().slice(before)
      return { tail, lines: stderrLines(tail), stillServing, session: session.output() }
    } finally {
      await session.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * Judge one refused save against the multi-line rule (T39–T43).
 *
 * Shared by `-011` and its regression step so the two cannot drift — the
 * regression is meant to re-run this criterion, not to paraphrase it.
 */
function expectRefusalIsOneEntryPerLine({ tail, lines, stillServing, session }: RefusedSave): void {
  // THEN (positive control): the refusal really was reported, and reported on
  // stderr. Without this, every absence below would pass on an empty slice —
  // a save the watcher ignored, or a report written to the wrong stream.
  expect(
    tail,
    `the refusal report did not reach stderr, so its shape cannot be judged:\n${session}`
  ).toContain(REFUSAL_HEADLINE)
  expect(
    lines.length,
    `a refusal is a headline, its detail rows and a closing instruction — saw ${lines.length} line(s):\n${JSON.stringify(tail)}`
  ).toBeGreaterThan(2)

  // THEN: the operator paid nothing for the typo. `reloadServer` decodes before
  // it touches the listener, so the previous server is still on the port.
  expect(
    stillServing,
    `the refused save took the running server down; it should still be serving:\n${session}`
  ).toBe('200')

  // THEN: no blank row anywhere in the report. `formatConfigRejection` pads its
  // block with two, and a blank inside the journal breaks the grammar (T13,
  // T40).
  const blanks = lines.filter((line) => line.trim() === '')
  expect(
    blanks,
    `the refusal report broke the journal with ${blanks.length} blank line(s):\n${JSON.stringify(tail)}`
  ).toEqual([])

  // THEN: every row is its own stamped entry — same clock, same tag, flush
  // left. A multi-line report entering the journal is split, not pasted.
  const unstamped = lines.filter((line) => !WATCH_ENTRY.test(line))
  expect(
    unstamped,
    `these refusal rows are not stamped journal entries ("HH:MM:SS [watch] Sentence", severity between clock and tag):\n${unstamped
      .map((line) => JSON.stringify(line))
      .join('\n')}\n\nfull report:\n${JSON.stringify(tail)}`
  ).toEqual([])

  // THEN: the severity word rides on the FIRST entry, between the clock and the
  // tag (T3, T41) — not after the tag, and not on every continuation row.
  expect(
    lines[0],
    `the first refusal entry does not carry "Error:" between the clock and the tag:\n${JSON.stringify(lines[0])}`
  ).toMatch(WATCH_ERROR_HEAD)
  const severityWords = lines.join('\n').split('Error:').length - 1
  expect(
    severityWords,
    `"Error:" appears ${severityWords} time(s) across the report; it belongs to the headline alone:\n${JSON.stringify(tail)}`
  ).toBe(1)
}

/**
 * Boot the app once under `NODE_ENV=production` and return everything it printed
 * up to and including the lifecycle line.
 *
 * No `--watch`: production has no journal, and the point of the capture is the
 * ONE line that must not change shape.
 */
async function captureProductionBoot(appName: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-'))
  const configPath = join(dir, 'app.json')
  await writeFile(configPath, pageApp(appName, 'PROD_SHAPE'), 'utf-8')

  const chunks: string[] = []
  const child: ChildProcess = spawn(...sovriumArgv(['start', configPath]), {
    stdio: 'pipe',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: '0',
      AUTH_SECRET: 'test-secret-for-e2e-testing-32chars',
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
        SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
      }),
    },
  })
  child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))

  try {
    return await new Promise<string>((resolve, reject) => {
      const poll = setInterval(() => {
        if (chunks.join('').includes('[server] listening on')) {
          clearInterval(poll)
          // Settle so the whole line has arrived, not just its head.
          setTimeout(() => resolve(chunks.join('')), 300)
        }
      }, 50)
      setTimeout(() => {
        clearInterval(poll)
        reject(new Error(`Production server never listened within 60s:\n${chunks.join('')}`))
      }, 60_000).unref()
    })
  } finally {
    child.kill()
    await Promise.all([
      rm(dir, { recursive: true, force: true }),
      rm(lockDir, { recursive: true, force: true }),
      rm(dataDir, { recursive: true, force: true }),
    ]).catch(() => {})
  }
}

/** The production envelope, byte-exact. */
function expectProductionListeningLine(output: string): void {
  const listening = output.split('\n').find((line) => line.includes('[server] listening on'))
  expect(
    listening,
    `the production listening line changed shape:\n${JSON.stringify(listening)}`
  ).toMatch(
    /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] \[INFO\] \[server\] listening on http:\/\/localhost:\d+$/
  )
}

/**
 * The four landmarks a boot-plus-two-saves session must contain.
 *
 * Every absence assertion in this file calls this FIRST. `-002`, `-003`, `-007`
 * and `-008` all say "X never appears", and a capture that is empty — a crashed
 * CLI, a harness reading the wrong stream — satisfies every one of them while
 * proving nothing. Asserting the landmarks converts each of those into a real
 * claim about a session that demonstrably happened.
 */
function expectSessionLandmarks(output: string): void {
  expect(output, `no startup banner in the captured session:\n${output}`).toMatch(
    /Sovrium v\d+\.\d+\.\d+/
  )
  expect(output, `the server never announced it was listening:\n${output}`).toContain(
    '[server] listening on'
  )
  const reloads = output.match(/\[watch] Server reloaded/g) ?? []
  expect(
    reloads,
    `expected two reload summaries in the captured session, saw ${reloads.length}:\n${output}`
  ).toHaveLength(2)
}

/** Every non-empty line strictly after the banner's `→` locator. */
function journalLines(output: string): readonly string[] {
  const locator = output.lastIndexOf(LOCATOR)
  if (locator === -1) return []
  const afterLocatorLine = output.indexOf('\n', locator)
  if (afterLocatorLine === -1) return []
  return output
    .slice(afterLocatorLine + 1)
    .split('\n')
    .filter((line) => line.trim() !== '')
}

test.describe('US-CLI-SERVER-LOGGING-JOURNAL: Development Journal Format', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'CLI-LOG-JOURNAL-001: should print every journal line flush left with a clock and a lowercase tag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a watched app booted with NODE_ENV unset, then saved twice
      const output = await bootAndSaveTwice('journal-grammar-app')

      // THEN: the session really happened — so the per-line check below is a
      // claim about real output rather than about an empty list.
      expectSessionLandmarks(output)
      const lines = journalLines(output)
      expect(
        lines.length,
        `no journal lines were printed after the banner locator:\n${output}`
      ).toBeGreaterThan(3)

      // WHEN: each line after the banner's locator is read as a journal entry
      const offenders = lines.filter((line) => !JOURNAL_LINE.test(line))

      // THEN: every one carries `HH:MM:SS [tag] Sentence` at column 0. The
      // clock is matched as a shape and never as a literal time — a fixture
      // pinning 13:18:52 would pass for one second a day.
      expect(
        offenders,
        `these journal lines do not read "HH:MM:SS [tag] Sentence" at column 0:\n${offenders
          .map((line) => JSON.stringify(line))
          .join('\n')}\n\nfull session:\n${output}`
      ).toEqual([])
    }
  )

  test(
    'CLI-LOG-JOURNAL-002: should never print two consecutive blank lines in a boot-plus-two-saves session',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a watched app booted and saved twice
      const output = await bootAndSaveTwice('journal-blank-lines-app')

      // THEN (positive control): the session contains a banner, a listening
      // line and both reload summaries, so an empty buffer cannot pass.
      expectSessionLandmarks(output)

      // WHEN: consecutive blank lines are counted across the whole document
      const lines = output.split('\n')
      const doubles = lines
        .map((line, index) => ({ line, index }))
        .filter(
          ({ line, index }) => index > 0 && line.trim() === '' && lines[index - 1]?.trim() === ''
        )
        .map(({ index }) => `line ${index + 1}, after: ${JSON.stringify(lines[index - 2] ?? '')}`)

      // THEN: there are none. A save's trailing newline meeting the next save's
      // leading newline is what would produce one.
      expect(
        doubles,
        `the session printed ${doubles.length} double blank line(s):\n${doubles.join(
          '\n'
        )}\n\nfull session:\n${output}`
      ).toEqual([])
    }
  )

  test(
    'CLI-LOG-JOURNAL-003: should separate the banner from the journal with exactly one blank line and keep the journal itself unbroken',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a watched app booted and saved twice
      const output = await bootAndSaveTwice('journal-spacing-app')

      // THEN (positive control): the landmarks the slices below depend on.
      expectSessionLandmarks(output)

      // WHEN: the rows between the banner's `→` locator and the first journal
      // entry are read
      const locator = output.lastIndexOf(LOCATOR)
      const locatorLineEnd = output.indexOf('\n', locator)
      const afterLocator = output.slice(locatorLineEnd + 1)
      const firstEntryOffset = afterLocator.split('\n').findIndex((line) => line.trim() !== '')

      // THEN: exactly one blank row — the banner's own closing blank (T13).
      expect(
        firstEntryOffset,
        `expected exactly one blank line between the "→" locator and the first journal entry, saw ${firstEntryOffset}:\n${JSON.stringify(
          afterLocator.slice(0, 200)
        )}`
      ).toBe(1)

      // WHEN: the window from `listening on` to the last reload summary is read
      const listeningIndex = output.indexOf('[server] listening on')
      const lastReloadIndex = output.lastIndexOf('[watch] Server reloaded')
      expect(
        lastReloadIndex,
        `the last reload summary came before the listening line:\n${output}`
      ).toBeGreaterThan(listeningIndex)
      const window = output.slice(listeningIndex, lastReloadIndex)

      // THEN: the journal is one unbroken block — zero blank rows inside it.
      const blanks = window
        .split('\n')
        .slice(1)
        .filter((line) => line.trim() === '')
      expect(
        blanks,
        `the journal was broken by ${blanks.length} blank line(s) between "listening on" and the last reload summary:\n${window}`
      ).toEqual([])
    }
  )

  test(
    'CLI-LOG-JOURNAL-004: should format the reload duration with formatDuration and no space before the unit',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a watched app booted and saved twice
      const output = await bootAndSaveTwice('journal-duration-app')
      expectSessionLandmarks(output)

      // WHEN: the reload summaries are read
      const summaries = output.match(/\[watch] Server reloaded in [^\n]*/g) ?? []
      expect(
        summaries,
        `expected two reload summaries, saw ${summaries.length}:\n${output}`
      ).toHaveLength(2)

      // THEN: each duration is one of `formatDuration`'s two outputs — `247ms` below
      // a second, `1.2s` at or above it (T27) — and never the raw `${durationMs} ms`
      // interpolation with a space.
      const malformed = summaries.filter(
        (summary) => !/\[watch] Server reloaded in (?:\d+ms|\d+\.\d s?|\d+\.\ds)$/.test(summary)
      )
      expect(
        malformed,
        `these reload summaries do not use formatDuration ("247ms" or "1.2s", no space):\n${malformed.join(
          '\n'
        )}`
      ).toEqual([])
      expect(output, `a reload summary still prints "<n> ms" with a space:\n${output}`).not.toMatch(
        /Server reloaded in \d+ ms/
      )
    }
  )

  test(
    'CLI-LOG-JOURNAL-005: should print the listening line with a clock and neither an ISO date nor a level when NODE_ENV is unset',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a watched app booted with NODE_ENV explicitly stripped — the
      // environment a local `sovrium start --watch` actually gives a developer
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
      const configPath = join(dir, 'app.json')
      await writeFile(configPath, pageApp('journal-dev-shape-app', 'DEV_SHAPE'), 'utf-8')
      try {
        const session = await bootJournalSession(configPath)
        try {
          // WHEN: the structured lifecycle line is read
          const output = session.output()
          expect(output, `no startup banner in the captured session:\n${output}`).toMatch(
            /Sovrium v\d+\.\d+\.\d+/
          )
          const listening = output
            .split('\n')
            .find((line) => line.includes('[server] listening on'))
          expect(listening, `the server never announced it was listening:\n${output}`).toBeTruthy()

          // THEN: it wears the journal's clock, not the production envelope.
          expect(
            listening,
            `the listening line is not in development journal shape:\n${JSON.stringify(listening)}`
          ).toMatch(/^\d{2}:\d{2}:\d{2} \[server\] listening on http:\/\/localhost:\d+$/)
          expect(
            listening,
            `the listening line still carries an ISO timestamp in development:\n${JSON.stringify(
              listening
            )}`
          ).not.toMatch(/\[\d{4}-\d{2}-\d{2}T/)
          expect(
            listening,
            `the listening line still carries a [LEVEL] in development:\n${JSON.stringify(
              listening
            )}`
          ).not.toContain('[INFO]')
        } finally {
          await session.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LOG-JOURNAL-006: should keep the production listening line byte-exact as [ISO] [INFO] [server] listening on',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: the same app booted with NODE_ENV=production
      // WHEN: the server boots and announces itself
      const output = await captureProductionBoot('journal-prod-shape-app')

      // THEN: the production envelope is untouched — this is the line every
      // log shipper and every E2E readiness wait already parses.
      expectProductionListeningLine(output)
    }
  )

  test(
    'CLI-LOG-JOURNAL-007: should never leave trailing whitespace on a line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a watched app booted and saved twice
      const output = await bootAndSaveTwice('journal-trailing-space-app')

      // THEN (positive control): a real session, so "no trailing whitespace"
      // is a claim about lines that exist.
      expectSessionLandmarks(output)

      // WHEN: every line of the session is inspected
      const offenders = output.split('\n').filter((line) => line !== '' && /[ \t]+$/.test(line))

      // THEN: none of them ends in a space or a tab (T35 #11).
      expect(
        offenders,
        `${offenders.length} line(s) carry trailing whitespace:\n${offenders
          .map((line) => JSON.stringify(line))
          .join('\n')}`
      ).toEqual([])
    }
  )

  test(
    'CLI-LOG-JOURNAL-008: should print the port-in-use warning with a lowercase [server] tag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: the default port already bound by something else and no PORT
      // set, so the CLI must take the EADDRINUSE fallback path
      const port = DEFAULT_PORT
      const releasePort = await occupyDefaultPort()

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
      const configPath = join(dir, 'app.json')
      await writeFile(configPath, pageApp('journal-tag-case-app', 'TAG_CASE'), 'utf-8')
      try {
        // WHEN: the CLI boots against the occupied port
        const session = await bootJournalSession(configPath, {
          port,
          env: UNSUPERVISED_DEFAULT_PORT_ENV,
        })
        try {
          const output = session.output()

          // THEN (positive control): the fallback path really ran — without
          // this, the absence assertion below would pass on a boot that never
          // hit EADDRINUSE at all.
          expect(
            output,
            `the port-in-use fallback never ran, so this test proves nothing about tag case:\n${output}`
          ).toMatch(/Port \d+ in use/)

          // THEN: the tag is lowercase, like every other source tag (T34).
          expect(output, `an uppercase [SERVER] tag is still emitted:\n${output}`).not.toContain(
            '[SERVER]'
          )
          expect(output, `the port-in-use warning lost its source tag:\n${output}`).toMatch(
            /\[server\] Port \d+ in use/
          )
        } finally {
          await session.cleanup()
        }
      } finally {
        await releasePort()
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LOG-JOURNAL-009: should keep the restart path stopped and listening lines in journal grammar',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)

      // GIVEN: a watched app declaring a table — a structural key, so editing
      // it forces the full-restart path rather than an in-place hot swap
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
      const configPath = join(dir, 'app.json')
      await writeFile(
        configPath,
        pageAndTableApp('journal-restart-app', 'RESTART_BEFORE', 'email'),
        'utf-8'
      )
      try {
        const session = await bootJournalSession(configPath)
        try {
          // WHEN: the table's field set changes, forcing a restart
          await settleWatcher()
          await writeFile(
            configPath,
            pageAndTableApp('journal-restart-app', 'RESTART_AFTER', 'phone'),
            'utf-8'
          )
          expect(
            await waitForCount(session, '[watch] Server reloaded', 1, 90_000),
            `the watcher never reported the restart:\n${session.output()}`
          ).toBe(true)
          await new Promise((resolve) => setTimeout(resolve, 1000))
          const output = session.output()

          // THEN (positive control): the restart really tore the listener down
          // and rebound it, so the grammar checks below have lines to check.
          expect(
            output,
            `the save did not take the full-restart path, so there is no "[server] stopped" to check:\n${output}`
          ).toContain('[server] stopped')
          const listeningLines = output
            .split('\n')
            .filter((line) => line.includes('[server] listening on'))
          expect(
            listeningLines,
            `a restart should rebind and announce twice, saw ${listeningLines.length}:\n${output}`
          ).toHaveLength(2)

          // THEN: the stopped line and BOTH listening lines read as journal
          // entries — a restart must not reintroduce a second grammar.
          const stopped = output.split('\n').filter((line) => line.includes('[server] stopped'))
          const offenders = [...stopped, ...listeningLines].filter(
            (line) => !JOURNAL_LINE.test(line)
          )
          expect(
            offenders,
            `these restart lines are not in journal shape:\n${offenders
              .map((line) => JSON.stringify(line))
              .join('\n')}`
          ).toEqual([])
        } finally {
          await session.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LOG-JOURNAL-010: should write a development warning as the word Warning on stderr',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: an occupied default port and no PORT set, whose EADDRINUSE
      // fallback is the one warning a development boot can be made to emit
      const port = DEFAULT_PORT
      const releasePort = await occupyDefaultPort()

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
      const configPath = join(dir, 'app.json')
      await writeFile(configPath, pageApp('journal-severity-app', 'SEVERITY'), 'utf-8')
      try {
        // WHEN: the CLI boots with NODE_ENV unset and hits the occupied port
        const session = await bootJournalSession(configPath, {
          port,
          env: UNSUPERVISED_DEFAULT_PORT_ENV,
        })
        try {
          const errors = session.stderr()

          // THEN (positive control): the warning really was emitted, and on
          // stderr — the routing half of the contract (T3).
          expect(
            errors,
            `the port-in-use warning did not reach stderr, so its shape cannot be judged:\n${session.output()}`
          ).toMatch(/Port \d+ in use/)

          // THEN: severity is the WORD, after the clock, with no glyph (T3,
          // T11) — and no ISO envelope, because this is a dev session.
          const warning = errors.split('\n').find((line) => /Port \d+ in use/.test(line))
          expect(
            warning,
            `the development warning is not in journal shape:\n${JSON.stringify(warning)}`
          ).toMatch(/^\d{2}:\d{2}:\d{2} Warning: \[server\] Port \d+ in use/)
          expect(
            warning,
            `the development warning still carries the production envelope:\n${JSON.stringify(
              warning
            )}`
          ).not.toContain('[WARN]')
        } finally {
          await session.cleanup()
        }
      } finally {
        await releasePort()
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LOG-JOURNAL-011: should split a refused config into one stamped journal entry per line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a watched app booted with NODE_ENV unset
      // WHEN: a save gives `meta.title` a number, and the decoder refuses it
      const refused = await saveARefusedConfig('journal-refusal-app')

      // THEN: the five-line report reads as journal entries, not as a block
      // pasted through a single-line printer.
      expectRefusalIsOneEntryPerLine(refused)
    }
  )

  test(
    'CLI-LOG-JOURNAL-012: should write an undeliverable message to the development journal, links included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a development session for an email/password app with NO SMTP
      // transport, so every outgoing message is composed and then dropped.
      //
      // Dropping it silently is what makes local development on an auth flow
      // impossible: the reset link the developer needs in order to click it
      // exists for one instant inside the process and is then discarded, and
      // the one-line "skipped sending" notice they DO get names the recipient
      // and the subject but not the URL. The journal is the terminal they are
      // already watching, so it is where the message belongs.
      //
      // WHEN: a password reset is requested for the seeded admin
      const output = await captureEmailJournal('journal-email-app')

      // THEN: the session is a real one — the positive control that keeps every
      // `.find` below from reporting "absent" for a boot that never happened.
      expect(output, `no startup banner in the captured session:\n${output}`).toMatch(
        /Sovrium v\d+\.\d+\.\d+/
      )
      expect(output, `the server never announced it was listening:\n${output}`).toContain(
        '[server] listening on'
      )

      const lines = journalLines(output)
      const recipient = lines.find((line) => line.includes(`To: ${JOURNAL_ADMIN_EMAIL}`))
      const subject = lines.find((line) => line.includes('Subject:'))
      const link = lines.find((line) => EMAIL_LINK_LINE.test(line))

      // AND: the message is in the terminal — who it was for, what it said, and
      // above all the URL, which is the only part that cannot be reconstructed.
      expect(recipient, `the journal never named the recipient:\n${output}`).toBeDefined()
      expect(subject, `the journal never printed the message subject:\n${output}`).toBeDefined()
      expect(
        link,
        `the journal never printed the reset link — the one part of an undeliverable message that cannot be reconstructed:\n${output}`
      ).toBeDefined()

      // AND: each row is a JOURNAL row, not a block pasted through a
      // single-line printer. Same contract as a refused config
      // (CLI-LOG-JOURNAL-011): one stamp and one lowercase tag per line, the
      // sentence flush against the tag.
      //
      // The LOWERCASE half is not incidental here: `JOURNAL_LINE` rejects an
      // uppercase tag, as CLI-LOG-JOURNAL-008 rejects `[SERVER]` (T34), so the rows
      // carry `[email]`.
      expect(recipient ?? '').toMatch(JOURNAL_LINE)
      expect(subject ?? '').toMatch(JOURNAL_LINE)
      expect(link ?? '').toMatch(JOURNAL_LINE)
    }
  )

  test(
    'CLI-LOG-JOURNAL-013: should keep the production notice one line, with no body and no links',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: the SAME app and the same missing transport, under
      // `NODE_ENV=production`. A production log is shipped, retained and read by
      // people who are not the developer, so the reasoning that puts a message body
      // in a dev terminal inverts completely: a reset link is a bearer credential,
      // and never belongs in a retained log.
      //
      // WHEN: a password reset is requested for the seeded admin
      const output = await captureProductionEmailNotice('journal-email-prod-app')

      // THEN: the one-line notice is there — the operator learns that a message was
      // dropped, and for whom.
      expect(output, `the production notice never appeared:\n${output}`).toContain(
        'skipped sending to'
      )

      // AND: nothing of the message itself follows it. `Link:` is the row that
      // matters; `To:` and `Subject:` are the rows that would surround it, and
      // asserting all three is what makes this a claim about the SHAPE rather than
      // about one unlucky substring. (The notice says `with subject "…"` in
      // lowercase prose, so it cannot satisfy these by accident.)
      expect(output).not.toMatch(/Link: http/)
      expect(output).not.toContain('Subject:')
      expect(output).not.toContain(`To: ${JOURNAL_ADMIN_EMAIL}`)
    }
  )

  test(
    'CLI-LOG-JOURNAL-014: should print one notice and no link when the public origin is not loopback, even with NODE_ENV unset',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: an email/password app with no mail transport, deployed behind a
      // public https origin. NODE_ENV is unset, exactly as the binary and the
      // container image leave it: a deployment is recognised by its origin,
      // not by a variable nobody is made to set.
      //
      // WHEN: a password reset is requested for the seeded admin
      const output = await captureProductionEmailNotice('journal-email-public-app', {
        NODE_ENV: '',
        BASE_URL: 'https://app.example.com',
      })

      // THEN: one notice, no message body, no link
      expectOneLineNoticeWithoutLinks(output, 'public BASE_URL')
    }
  )

  test(
    'CLI-LOG-JOURNAL-015: should print one notice and no link when a reverse proxy is declared in front of a loopback server',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: the same app on a loopback socket with no BASE_URL, behind a
      // declared reverse proxy (TRUSTED_PROXY_HOPS=1) — the ordinary shape of
      // a server published by Caddy or nginx on the same machine. Visitors
      // arrive from elsewhere even though the socket is local, so its log is
      // not one developer's terminal.
      //
      // WHEN: a password reset is requested for the seeded admin
      const output = await captureProductionEmailNotice('journal-email-proxied-app', {
        NODE_ENV: '',
        BASE_URL: '',
        TRUSTED_PROXY_HOPS: '1',
      })

      // THEN: one notice, no message body, no link
      expectOneLineNoticeWithoutLinks(output, 'loopback behind a declared proxy')
    }
  )

  test(
    'CLI-LOG-JOURNAL-016: should print one notice and no link on a public origin even when SOVRIUM_ALLOW_INSECURE relaxes the transport',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: a public https origin whose operator relaxed cookies and CSRF
      // with SOVRIUM_ALLOW_INSECURE=1. That flag relaxes the TRANSPORT; it does
      // not make the server's log a private terminal.
      //
      // WHEN: a password reset is requested for the seeded admin
      const output = await captureProductionEmailNotice('journal-email-insecure-app', {
        NODE_ENV: '',
        BASE_URL: 'https://app.example.com',
        SOVRIUM_ALLOW_INSECURE: '1',
      })

      // THEN: one notice, no message body, no link
      expectOneLineNoticeWithoutLinks(output, 'public BASE_URL with SOVRIUM_ALLOW_INSECURE')
    }
  )

  // ==========================================================================
  // @regression test - ONE workflow test consolidating every @spec above.
  //
  // Four processes rather than one, because the criteria genuinely need four
  // environments and no merge can produce them: a development watch session
  // (the journal itself), a development boot against an occupied port (the
  // severity and tag-case paths), a watch session whose next save the decoder
  // refuses (the multi-line report), and a production boot (the envelope that
  // must NOT change). Collapsing them would test one and quietly drop the rest.
  // The last four boots are all production-shaped email notices, kept
  // contiguous: NODE_ENV=production, then a public origin, a declared proxy and
  // a public origin under SOVRIUM_ALLOW_INSECURE, each its own deployment.
  // ==========================================================================

  test(
    'CLI-LOG-JOURNAL-REGRESSION: developer reads one journal across a boot, two hot saves, a restart and a refused save',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)

      // GIVEN: a watched app booted with NODE_ENV unset, then saved twice —
      // the ordinary morning of a developer running a local `sovrium start --watch`.
      const session = await bootAndSaveTwice('journal-regression-app')

      await test.step('CLI-LOG-JOURNAL-001: every journal line is flush left with a clock and a lowercase tag', async () => {
        expectSessionLandmarks(session)
        const lines = journalLines(session)
        expect(
          lines.length,
          `no journal lines were printed after the banner locator:\n${session}`
        ).toBeGreaterThan(3)
        const offenders = lines.filter((line) => !JOURNAL_LINE.test(line))
        expect(
          offenders,
          `these journal lines do not read "HH:MM:SS [tag] Sentence" at column 0:\n${offenders
            .map((line) => JSON.stringify(line))
            .join('\n')}`
        ).toEqual([])
      })

      await test.step('CLI-LOG-JOURNAL-002: no two consecutive blank lines anywhere in the session', async () => {
        const lines = session.split('\n')
        const doubles = lines
          .map((line, index) => ({ line, index }))
          .filter(
            ({ line, index }) => index > 0 && line.trim() === '' && lines[index - 1]?.trim() === ''
          )
          .map(({ index }) => `line ${index + 1}`)
        expect(
          doubles,
          `the session printed ${doubles.length} double blank line(s) at ${doubles.join(', ')}`
        ).toEqual([])
      })

      await test.step('CLI-LOG-JOURNAL-003: one blank after the banner locator, none inside the journal', async () => {
        const locator = session.lastIndexOf(LOCATOR)
        const afterLocator = session.slice(session.indexOf('\n', locator) + 1)
        expect(
          afterLocator.split('\n').findIndex((line) => line.trim() !== ''),
          `expected exactly one blank line between the "→" locator and the first journal entry:\n${JSON.stringify(
            afterLocator.slice(0, 200)
          )}`
        ).toBe(1)

        const listeningIndex = session.indexOf('[server] listening on')
        const lastReloadIndex = session.lastIndexOf('[watch] Server reloaded')
        const blanks = session
          .slice(listeningIndex, lastReloadIndex)
          .split('\n')
          .slice(1)
          .filter((line) => line.trim() === '')
        expect(
          blanks,
          `the journal was broken by ${blanks.length} blank line(s) between "listening on" and the last reload summary`
        ).toEqual([])
      })

      await test.step('CLI-LOG-JOURNAL-004: the reload duration goes through formatDuration', async () => {
        const summaries = session.match(/\[watch] Server reloaded in [^\n]*/g) ?? []
        expect(summaries, `expected two reload summaries, saw ${summaries.length}`).toHaveLength(2)
        const malformed = summaries.filter(
          (summary) => !/\[watch] Server reloaded in (?:\d+ms|\d+\.\ds)$/.test(summary)
        )
        expect(
          malformed,
          `these reload summaries do not use formatDuration:\n${malformed.join('\n')}`
        ).toEqual([])
        expect(session, 'a reload summary still prints "<n> ms" with a space').not.toMatch(
          /Server reloaded in \d+ ms/
        )
      })

      await test.step('CLI-LOG-JOURNAL-005: the listening line wears the clock, not the production envelope', async () => {
        const listening = session.split('\n').find((line) => line.includes('[server] listening on'))
        expect(
          listening,
          `the listening line is not in development journal shape:\n${JSON.stringify(listening)}`
        ).toMatch(/^\d{2}:\d{2}:\d{2} \[server\] listening on http:\/\/localhost:\d+$/)
        expect(listening, 'the listening line still carries an ISO timestamp').not.toMatch(
          /\[\d{4}-\d{2}-\d{2}T/
        )
        expect(listening, 'the listening line still carries a [LEVEL]').not.toContain('[INFO]')
      })

      await test.step('CLI-LOG-JOURNAL-007: no line carries trailing whitespace', async () => {
        const offenders = session.split('\n').filter((line) => line !== '' && /[ \t]+$/.test(line))
        expect(
          offenders,
          `${offenders.length} line(s) carry trailing whitespace:\n${offenders
            .map((line) => JSON.stringify(line))
            .join('\n')}`
        ).toEqual([])
      })

      // WHEN: the same developer edits a structural key — a table field — the
      // save takes the restart path instead of the in-place swap.
      const restartDir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
      const restartConfig = join(restartDir, 'app.json')
      await writeFile(
        restartConfig,
        pageAndTableApp('journal-regression-restart', 'RESTART_BEFORE', 'email'),
        'utf-8'
      )
      try {
        const restartSession = await bootJournalSession(restartConfig)
        try {
          await settleWatcher()
          await writeFile(
            restartConfig,
            pageAndTableApp('journal-regression-restart', 'RESTART_AFTER', 'phone'),
            'utf-8'
          )
          expect(
            await waitForCount(restartSession, '[watch] Server reloaded', 1, 90_000),
            `the watcher never reported the restart:\n${restartSession.output()}`
          ).toBe(true)
          await new Promise((resolve) => setTimeout(resolve, 1000))

          await test.step('CLI-LOG-JOURNAL-009: the restart keeps stopped and listening in journal grammar', async () => {
            const output = restartSession.output()
            expect(output, 'the save did not take the full-restart path').toContain(
              '[server] stopped'
            )
            const lifecycle = output
              .split('\n')
              .filter(
                (line) =>
                  line.includes('[server] stopped') || line.includes('[server] listening on')
              )
            expect(
              lifecycle,
              `a restart should print one stop and two listening lines, saw ${lifecycle.length}:\n${output}`
            ).toHaveLength(3)
            const offenders = lifecycle.filter((line) => !JOURNAL_LINE.test(line))
            expect(
              offenders,
              `these restart lines are not in journal shape:\n${offenders
                .map((line) => JSON.stringify(line))
                .join('\n')}`
            ).toEqual([])
          })
        } finally {
          await restartSession.cleanup()
        }
      } finally {
        await rm(restartDir, { recursive: true, force: true })
      }

      // WHEN: the port is already taken — the one warning a development boot
      // can be made to emit on demand.
      const port = DEFAULT_PORT
      const releasePort = await occupyDefaultPort()
      const busyDir = await mkdtemp(join(tmpdir(), 'sovrium-journal-'))
      const busyConfig = join(busyDir, 'app.json')
      await writeFile(busyConfig, pageApp('journal-regression-busy', 'BUSY'), 'utf-8')
      try {
        const busySession = await bootJournalSession(busyConfig, {
          port,
          env: UNSUPERVISED_DEFAULT_PORT_ENV,
        })
        try {
          await test.step('CLI-LOG-JOURNAL-008: the port-in-use warning carries a lowercase [server] tag', async () => {
            const output = busySession.output()
            expect(output, 'the port-in-use fallback never ran').toMatch(/Port \d+ in use/)
            expect(output, 'an uppercase [SERVER] tag is still emitted').not.toContain('[SERVER]')
            expect(output, 'the port-in-use warning lost its source tag').toMatch(
              /\[server\] Port \d+ in use/
            )
          })

          await test.step('CLI-LOG-JOURNAL-010: severity is the word Warning, on stderr', async () => {
            const errors = busySession.stderr()
            expect(errors, 'the port-in-use warning did not reach stderr').toMatch(
              /Port \d+ in use/
            )
            const warning = errors.split('\n').find((line) => /Port \d+ in use/.test(line))
            expect(
              warning,
              `the development warning is not in journal shape:\n${JSON.stringify(warning)}`
            ).toMatch(/^\d{2}:\d{2}:\d{2} Warning: \[server\] Port \d+ in use/)
            expect(warning, 'the development warning still carries [WARN]').not.toContain('[WARN]')
          })
        } finally {
          await busySession.cleanup()
        }
      } finally {
        await releasePort()
        await rm(busyDir, { recursive: true, force: true })
      }

      // WHEN: the developer mistypes — a property given the wrong type — and
      // the decoder refuses the save outright.
      const refused = await saveARefusedConfig('journal-regression-refusal')

      await test.step('CLI-LOG-JOURNAL-011: a refused config is one stamped entry per line', async () => {
        expectRefusalIsOneEntryPerLine(refused)
      })

      // THEN: and none of it touched production, where the envelope every log
      // shipper parses stays byte-identical.
      await test.step('CLI-LOG-JOURNAL-006: the production listening line is unchanged', async () => {
        expectProductionListeningLine(await captureProductionBoot('journal-regression-prod'))
      })

      // The undeliverable-message pair. Two more processes, because the whole
      // point of the pair is that the SAME request produces two different
      // shapes depending on the mode, and no single boot can show both.
      await test.step('CLI-LOG-JOURNAL-012: an undeliverable message reaches the dev journal, links included', async () => {
        const emailOutput = await captureEmailJournal('journal-regression-email')
        expect(emailOutput, `no startup banner in the captured session:\n${emailOutput}`).toMatch(
          /Sovrium v\d+\.\d+\.\d+/
        )
        const emailLines = journalLines(emailOutput)
        const subject = emailLines.find((line) => line.includes('Subject:'))
        const link = emailLines.find((line) => EMAIL_LINK_LINE.test(line))
        expect(subject, `the journal never printed the subject:\n${emailOutput}`).toBeDefined()
        expect(link, `the journal never printed the reset link:\n${emailOutput}`).toBeDefined()
        expect(subject ?? '').toMatch(JOURNAL_LINE)
        expect(link ?? '').toMatch(JOURNAL_LINE)
      })

      await test.step('CLI-LOG-JOURNAL-013: production keeps the one-line notice and prints no link', async () => {
        const prodEmailOutput = await captureProductionEmailNotice('journal-regression-email-prod')
        expect(prodEmailOutput).toContain('skipped sending to')
        expect(prodEmailOutput).not.toMatch(/Link: http/)
        expect(prodEmailOutput).not.toContain('Subject:')
      })

      await test.step('CLI-LOG-JOURNAL-014: a public origin with NODE_ENV unset prints one notice and no link', async () => {
        const output = await captureProductionEmailNotice('journal-regression-email-public', {
          NODE_ENV: '',
          BASE_URL: 'https://app.example.com',
        })
        expectOneLineNoticeWithoutLinks(output, 'public BASE_URL')
      })

      await test.step('CLI-LOG-JOURNAL-015: a declared reverse proxy in front of a loopback server prints one notice and no link', async () => {
        const output = await captureProductionEmailNotice('journal-regression-email-proxied', {
          NODE_ENV: '',
          BASE_URL: '',
          TRUSTED_PROXY_HOPS: '1',
        })
        expectOneLineNoticeWithoutLinks(output, 'loopback behind a declared proxy')
      })

      await test.step('CLI-LOG-JOURNAL-016: SOVRIUM_ALLOW_INSECURE on a public origin still prints one notice and no link', async () => {
        const output = await captureProductionEmailNotice('journal-regression-email-insecure', {
          NODE_ENV: '',
          BASE_URL: 'https://app.example.com',
          SOVRIUM_ALLOW_INSECURE: '1',
        })
        expectOneLineNoticeWithoutLinks(output, 'public BASE_URL with SOVRIUM_ALLOW_INSECURE')
      })
    }
  )
})
