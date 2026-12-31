/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand, TEST_ENCRYPTION_KEY } from '@/specs/fixtures/cli'
import { TEST_SERVER_BIND_HOST } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for `<lockDir>/status.json` — the machine-readable status channel
 *
 * Source: src/infrastructure/server/lock-file.ts,
 *         src/cli/commands/start.ts, src/cli/commands/reload-server.ts,
 *         src/infrastructure/server/lock-file-cleanup.ts
 *
 * Behaviour under test: a running instance must publish what it is doing in a
 * shape a PROGRAM can read — the desktop shell, a CI step, or the AI that just
 * edited the config and has to find out whether the edit was taken.
 *
 * ## Why every assertion here reads a FILE rather than a log line
 *
 * The three readers this channel exists for are precisely the three that cannot
 * read the terminal. The shell needs the port before it knows the port; the AI
 * is talking to a different process; and the one state that matters most —
 * nothing is listening — is the state in which an HTTP probe cannot answer
 * either. A `[watch] …` line is therefore not a substitute for this file, and a
 * spec that asserted on one would be measuring another channel.
 *
 * ## Why the assertions are cross-checked against something else
 *
 * A status file is trusted by construction: nobody looks behind it. So each
 * criterion pins its value against an INDEPENDENT source of the same fact — the
 * `X-Sovrium-Config` response header for the hash, the lock file for the pid, a
 * live HTTP fetch for the port, the served HTML for what is actually running.
 * A file that merely parses, or that agrees only with itself, would satisfy a
 * weaker spec while telling its reader anything at all.
 */

/** Everything a criterion needs from a spawned instance. */
interface Instance {
  readonly url: string
  readonly port: number
  readonly lockDir: string
  /** Everything the CLI has printed so far — for SEQUENCING, never assertions. */
  readonly output: () => string
  /** True once `needle` has been printed, false at the deadline. */
  readonly waitForText: (needle: string, budgetMs: number) => Promise<boolean>
  /** Send a signal and resolve once the process has actually exited. */
  readonly stop: (signal: NodeJS.Signals) => Promise<boolean>
  readonly cleanup: () => Promise<void>
}

/** What this file expects to find in `status.json`, read defensively. */
interface ReloadRecord {
  readonly at?: unknown
  readonly kind?: unknown
  readonly durationMs?: unknown
  readonly outcome?: unknown
  readonly phase?: unknown
  readonly summary?: unknown
  readonly graphHash?: unknown
  readonly findings?: readonly Readonly<Record<string, unknown>>[]
}

interface StatusDocument {
  readonly seq?: unknown
  readonly state?: unknown
  readonly pid?: unknown
  readonly port?: unknown
  readonly configHash?: unknown
  readonly configPath?: unknown
  readonly updatedAt?: unknown
  readonly lastReload?: ReloadRecord
}

/** Safety budget for a reload to be both applied and published. Generous. */
const RELOAD_DEADLINE_MS = 20_000

/**
 * The port a `sovrium start` banner says it bound, or `null` before one is
 * printed. Every instance here boots on `PORT=0` and reads its port back.
 *
 * Reserving a "free" port up front — bind 0, read it, close, hand the number to
 * a CLI that binds later — is a time-of-check/time-of-use race: under a loaded
 * sweep another worker takes the port in the gap, and since a `PORT` set on
 * purpose refuses a busy port, the boot dies with "Port N is in use; refusing
 * to start". `PORT=0` cannot lose that race. A reload rebinds the port the
 * listener ACTUALLY holds, never the requested 0 (`restartServer` in
 * `src/cli/commands/reload-restart.ts`), so a URL read at boot stays valid across a
 * reload — and a reload that drifted would leave it dead, which is what the
 * stability criteria catch.
 */
function boundPortIn(text: string): number | null {
  const port = text.match(/http:\/\/[^:\s]+:(\d+)/)?.[1]
  return port === undefined ? null : Number(port)
}

/**
 * Spawn `sovrium start <config> [--watch]` on `PORT=0` with an
 * isolated lock dir and data dir, and resolve once it is serving.
 *
 * `watch` is a parameter rather than two harnesses because the channel is NOT a
 * watch feature: CLI-START-STATUS-001 and -005 boot without it deliberately.
 * An instance that only described itself while watching would leave the shell
 * blind for every ordinary run, which is most of them.
 */
async function bootInstance(configPath: string, watch: boolean): Promise<Instance> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-'))
  const args = sovriumArgv(['start', configPath, ...(watch ? ['--watch'] : [])])
  const child = spawn(...args, {
    stdio: 'pipe',
    env: {
      ...process.env,
      PORT: '0',
      SOVRIUM_BIND_HOST: TEST_SERVER_BIND_HOST,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
        SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
      }),
    },
  })

  const chunks: string[] = []
  const output = () => chunks.join('')
  let exited = false
  child.on('exit', () => {
    exited = true
  })

  const cleanup = async () => {
    child.kill()
    await Promise.all([
      rm(lockDir, { recursive: true, force: true }),
      rm(dataDir, { recursive: true, force: true }),
    ]).catch(() => {})
  }

  const waitForText = async (needle: string, budgetMs: number): Promise<boolean> => {
    const deadline = Date.now() + budgetMs
    while (Date.now() < deadline) {
      if (output().includes(needle)) return true
      await new Promise((r) => setTimeout(r, 100))
    }
    return false
  }

  const stop = async (signal: NodeJS.Signals): Promise<boolean> => {
    child.kill(signal)
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      if (exited) return true
      await new Promise((r) => setTimeout(r, 50))
    }
    return exited
  }

  try {
    const port = await new Promise<number>((resolveReady, reject) => {
      // A watched instance announces `[watch] Watching`; a plain one never
      // does, so its readiness marker is the listening line itself.
      const marker = watch ? '[watch] Watching' : 'listening on'
      const handle = (data: Buffer) => {
        chunks.push(data.toString())
        const bound = boundPortIn(output())
        if (bound !== null && output().includes(marker)) resolveReady(bound)
      }
      child.stdout?.on('data', handle)
      child.stderr?.on('data', handle)
      child.on('exit', (code) =>
        reject(new Error(`CLI exited (${code}) before it was serving:\n${output()}`))
      )
      setTimeout(
        () => reject(new Error(`Server not ready after 30s:\n${output()}`)),
        30_000
      ).unref()
    })
    return {
      url: `http://${TEST_SERVER_BIND_HOST}:${port}`,
      port,
      lockDir,
      output,
      waitForText,
      stop,
      cleanup,
    }
  } catch (error) {
    await cleanup()
    throw error
  }
}

/** The status document, or `undefined` when the file is absent or half-written. */
async function readStatus(lockDir: string): Promise<StatusDocument | undefined> {
  try {
    const raw = await readFile(join(lockDir, 'status.json'), 'utf-8')
    return JSON.parse(raw) as StatusDocument
  } catch {
    return undefined
  }
}

/**
 * Poll `status.json` until `predicate` holds, returning the LAST document read
 * (or `undefined` if the file never appeared).
 *
 * The retry is not a way of tolerating a half-written file — the write is
 * specified as atomic — but of tolerating the gap between the watcher printing
 * its line and the publisher finishing its write. Returning the last document
 * rather than a boolean is what lets a failure message show what WAS published.
 */
async function readStatusUntil(
  lockDir: string,
  predicate: (status: StatusDocument) => boolean,
  budgetMs: number
): Promise<StatusDocument | undefined> {
  const deadline = Date.now() + budgetMs
  let last: StatusDocument | undefined
  while (Date.now() < deadline) {
    const status = await readStatus(lockDir)
    if (status !== undefined) {
      last = status
      if (predicate(status)) return status
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  return last
}

/** The lock file beside it — the independent witness that an instance exists. */
async function readLock(lockDir: string): Promise<Record<string, unknown> | undefined> {
  try {
    return JSON.parse(await readFile(join(lockDir, 'lock'), 'utf-8')) as Record<string, unknown>
  } catch {
    return undefined
  }
}

/** Fetch the root page, treating a refused connection (mid-reload) as empty. */
async function fetchBody(url: string): Promise<string> {
  return fetch(url)
    .then((response) => (response.ok ? response.text() : ''))
    .catch(() => '')
}

/** Poll the root page until it carries `marker`, returning the last body read. */
async function fetchBodyUntil(url: string, marker: string, budgetMs: number): Promise<string> {
  const deadline = Date.now() + budgetMs
  let body = ''
  while (Date.now() < deadline) {
    body = await fetchBody(url)
    if (body.includes(marker)) return body
    await new Promise((r) => setTimeout(r, 200))
  }
  return body
}

/** The hash the running server publishes about itself, or `null`. */
async function fetchConfigHeader(url: string): Promise<string | null> {
  return fetch(url)
    .then((response) => response.headers.get('x-sovrium-config'))
    .catch(() => null)
}

// ─── Config shapes ───────────────────────────────────────────────────────────

/** A one-page YAML config whose only variable is the text the page serves. */
const pageConfig = (text: string): string =>
  [
    'name: status-file-app',
    'pages:',
    '  - name: home',
    '    path: /',
    '    components:',
    '      - type: text',
    `        content: ${text}`,
    '',
  ].join('\n')

/**
 * The same page plus a table — a RESTART-class change (`tables` is a restart
 * key in `classifyConfigChange`), so this save must take the teardown path.
 */
const pageAndTableConfig = (text: string): string =>
  [
    pageConfig(text),
    'tables:',
    '  - name: leads',
    '    fields:',
    '      - name: email',
    '        type: single-line-text',
    '',
  ].join('\n')

/** A config AppSchema refuses: no component type is spelled like this. */
const refusedConfig = (): string =>
  [
    'name: status-file-app',
    'pages:',
    '  - name: home',
    '    path: /',
    '    components:',
    '      - type: no-such-component-type',
    '        content: This save must be refused',
    '',
  ].join('\n')

/**
 * The credential a mistyped `env:` block hands the decoder.
 *
 * `EXAMPLE` rather than a realistic key shape, so the string is greppable in a
 * failure message and never reads as a real secret that escaped into the tree.
 */
const LEAKED_SECRET = 'sk_live_EXAMPLE'

/**
 * A refused config whose refusal MESSAGE carries a credential.
 *
 * `env:` is a list of declarations; written as a mapping it fails the decode,
 * and `reportInput: true` renders the rejected value into the terminal's message — which
 * for an `env:` block is a credential by definition. The published
 * file carries the shape alone.
 */
const refusedConfigCarryingASecret = (): string =>
  [
    'name: status-file-app',
    'env:',
    `  STRIPE_SECRET_KEY: ${LEAKED_SECRET}`,
    'pages:',
    '  - name: home',
    '    path: /',
    '    components:',
    '      - type: text',
    '        content: This save must be refused without publishing its value',
    '',
  ].join('\n')

/** Create a temp project holding `app.yaml`, and the function that removes it. */
async function createProject(
  content: string
): Promise<{ readonly configPath: string; readonly dispose: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-status-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, content, 'utf-8')
  return { configPath, dispose: () => rm(dir, { recursive: true, force: true }) }
}

// ─── Criteria ────────────────────────────────────────────────────────────────

/**
 * CLI-START-STATUS-001 — a plain `sovrium start` publishes its own state.
 *
 * GIVEN a one-page `app.yaml` started WITHOUT `--watch` on the port it bound, with
 *       `SOVRIUM_LOCK_DIR` pointing at an empty directory
 * WHEN the server is serving
 * THEN `<lockDir>/status.json` parses, reads `state: "serving"`, and its `pid`,
 *      `port`, `configHash` and `configPath` each agree with an independent
 *      witness — the lock file's pid, the bound port, the `X-Sovrium-Config`
 *      header, and the absolute path of the config.
 *
 * ## Why no `--watch`
 *
 * The channel describes an INSTANCE, not a watch session. A shell supervising a
 * production-shaped run, a `docker run`, or a CI job needs the port and the
 * hash exactly as much as a developer's watch loop does, and it is the one that
 * has no terminal to fall back on. Publishing only under `--watch` would be a
 * channel that exists wherever it is least needed.
 *
 * ## Why the cross-checks, one by one
 *
 * `configHash` against `X-Sovrium-Config` is the important one: both are meant
 * to come from `resolveConfigAnchor`, so a divergence means the file is
 * describing a config the server is not running — which is the precise failure
 * a status channel makes dangerous rather than merely useless. `pid` against
 * the lock file proves the two sidecars describe the same process. `port`
 * against a live fetch proves the number is usable rather than merely present.
 */
async function expectPlainStartToPublishStatus(): Promise<void> {
  const project = await createProject(pageConfig('Plain start, serving'))
  try {
    const instance = await bootInstance(project.configPath, false)
    try {
      // Positive control: the server really is up and serving this config.
      const body = await fetchBodyUntil(instance.url, 'Plain start, serving', 10_000)
      expect(body).toContain('Plain start, serving')

      const header = await fetchConfigHeader(instance.url)
      expect(header, 'the booted server emitted no X-Sovrium-Config header').toBeTruthy()

      const lock = await readLock(instance.lockDir)
      expect(
        lock,
        `no lock file in ${instance.lockDir} — the instance never registered`
      ).toBeDefined()

      const status = await readStatusUntil(
        instance.lockDir,
        (s) => s.state === 'serving',
        RELOAD_DEADLINE_MS
      )
      expect(
        status,
        `no parseable status.json in ${instance.lockDir} — a plain \`sovrium start\` published ` +
          `nothing at all, so a supervisor has no way to learn the port or the config it runs`
      ).toBeDefined()

      expect(
        status?.state,
        `status.json reports a state other than "serving" while the server is serving`
      ).toBe('serving')
      expect(
        status?.pid,
        `status.json and the lock file disagree about which process this is`
      ).toBe(lock?.pid)
      expect(
        status?.port,
        `status.json does not publish the port the server actually bound (${instance.port})`
      ).toBe(instance.port)
      expect(
        status?.configHash,
        `status.json publishes a config hash the server does not: the file describes a ` +
          `configuration that is not running`
      ).toBe(header)
      expect(status?.configPath).toBe(resolve(project.configPath))
      expect(typeof status?.updatedAt).toBe('string')
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

/**
 * CLI-START-STATUS-002 — a HOT save is published with its outcome.
 *
 * GIVEN a watched `app.yaml` serving `HOT_BEFORE`, whose `status.json` has been
 *       read once
 * WHEN only the page text changes — a render-only edit, which
 *      `classifyConfigChange` sends down the in-place hot-swap path
 * THEN `status.json` reads `state: "serving"` again with a HIGHER `seq`, a
 *      `configHash` that both changed and matches the new `X-Sovrium-Config`,
 *      and a `lastReload` reading `kind: "hot"`, `outcome: "success"` with a
 *      finite `durationMs`.
 *
 * ## What the `seq` assertion is for
 *
 * `state` alone cannot answer "did anything happen since I last looked?": a
 * successful save begins and ends at `serving`, so a poller comparing states
 * sees no change at all and concludes its edit was ignored. That is the
 * confusion this channel exists to end, and a monotonic counter is the smallest
 * thing that ends it. Asserting it INCREASED, rather than asserting a value,
 * keeps the criterion independent of how many writes a boot performs.
 */
async function expectHotSaveToBeRecorded(): Promise<void> {
  const project = await createProject(pageConfig('HOT_BEFORE'))
  try {
    const instance = await bootInstance(project.configPath, true)
    try {
      const before = await readStatusUntil(
        instance.lockDir,
        (s) => s.state === 'serving',
        RELOAD_DEADLINE_MS
      )
      expect(
        before,
        `no status.json was published at boot, so this run cannot say anything about what a ` +
          `save does to it`
      ).toBeDefined()
      const seqBefore = typeof before?.seq === 'number' ? before.seq : -1
      expect(
        seqBefore,
        `status.json carries no numeric \`seq\`: ${JSON.stringify(before)}`
      ).toBeGreaterThanOrEqual(0)

      await writeFile(project.configPath, pageConfig('HOT_AFTER'), 'utf-8')
      expect(
        await instance.waitForText('[watch] Server reloaded', 60_000),
        `the watcher never reported a reload:\n${instance.output()}`
      ).toBe(true)

      // Control: the edit is genuinely live, so anything the file says about it
      // is a claim about a real event rather than about a save that did nothing.
      const body = await fetchBodyUntil(instance.url, 'HOT_AFTER', RELOAD_DEADLINE_MS)
      expect(body).toContain('HOT_AFTER')
      expect(body).not.toContain('HOT_BEFORE')

      const after = await readStatusUntil(
        instance.lockDir,
        (s) => s.lastReload !== undefined && s.state === 'serving',
        RELOAD_DEADLINE_MS
      )
      expect(
        after?.lastReload,
        `status.json records no \`lastReload\` after a successful save, so the AI that made ` +
          `the edit has no way to learn it was taken:\n${JSON.stringify(after)}`
      ).toBeDefined()
      expect(after?.state).toBe('serving')
      expect(
        typeof after?.seq === 'number' ? after.seq : -1,
        `\`seq\` did not advance across a reload (${JSON.stringify(before?.seq)} → ` +
          `${JSON.stringify(after?.seq)}), so a poller cannot tell a fresh verdict from a stale one`
      ).toBeGreaterThan(seqBefore)

      const header = await fetchConfigHeader(instance.url)
      expect(after?.configHash).not.toBe(before?.configHash)
      expect(
        after?.configHash,
        `status.json still publishes a hash the reloaded server does not emit`
      ).toBe(header)

      expect(after?.lastReload?.kind, `a render-only edit was not recorded as a hot swap`).toBe(
        'hot'
      )
      expect(after?.lastReload?.outcome).toBe('success')
      expect(typeof after?.lastReload?.durationMs).toBe('number')
      expect(typeof after?.lastReload?.at).toBe('string')
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

/**
 * CLI-START-STATUS-003 — a RESTART-class save is published as one.
 *
 * GIVEN a watched `app.yaml` serving `RESTART_BEFORE` and declaring no tables
 * WHEN one save adds a table and changes the page text — `tables` is a restart
 *      key, so the listener is genuinely torn down and rebound
 * THEN the watcher announces the full restart, and `status.json` reads
 *      `state: "serving"` with `lastReload.kind: "restart"`,
 *      `outcome: "success"` — and the `port` it publishes still answers with
 *      the new content.
 *
 * ## Why `kind` has to be distinguishable at all
 *
 * The two paths cost the caller different things. A hot swap keeps every open
 * connection; a restart drops them, so a shell holding a websocket, an SSE
 * stream or a browser tab has to expect a reconnect for one and not the other.
 * A channel that reported both as "reloaded" would leave the supervisor
 * guessing exactly where guessing is expensive.
 *
 * ## Why the port is re-fetched rather than compared
 *
 * A restart rebinds. Publishing the port it MEANT to bind while something else
 * holds it is the failure mode that matters, and only a live request
 * distinguishes the two.
 */
async function expectRestartSaveToBeRecorded(): Promise<void> {
  const project = await createProject(pageConfig('RESTART_BEFORE'))
  try {
    const instance = await bootInstance(project.configPath, true)
    try {
      const before = await fetchBodyUntil(instance.url, 'RESTART_BEFORE', 10_000)
      expect(before).toContain('RESTART_BEFORE')

      await writeFile(project.configPath, pageAndTableConfig('RESTART_AFTER'), 'utf-8')
      expect(
        await instance.waitForText('full restart', 60_000),
        `the save was not classified as a restart, so this run cannot say what a restart ` +
          `publishes:\n${instance.output()}`
      ).toBe(true)
      expect(
        await instance.waitForText('[watch] Server reloaded', 90_000),
        `the restart never completed:\n${instance.output()}`
      ).toBe(true)

      const status = await readStatusUntil(
        instance.lockDir,
        (s) => s.lastReload?.kind === 'restart',
        RELOAD_DEADLINE_MS
      )
      expect(
        status?.lastReload,
        `status.json records no \`lastReload\` after a restart-class save:\n${JSON.stringify(status)}`
      ).toBeDefined()
      expect(
        status?.lastReload?.kind,
        `a save that tore the listener down and rebound it was not published as a restart — a ` +
          `supervisor holding an open connection has no way to know it must reconnect`
      ).toBe('restart')
      expect(status?.lastReload?.outcome).toBe('success')
      expect(status?.state).toBe('serving')

      // THEN: the published port is usable, not merely remembered.
      expect(status?.port).toBe(instance.port)
      const after = await fetchBodyUntil(
        `http://${TEST_SERVER_BIND_HOST}:${String(status?.port)}`,
        'RESTART_AFTER',
        RELOAD_DEADLINE_MS
      )
      expect(
        after,
        `nothing answered on the port status.json publishes after a restart rebound it`
      ).toContain('RESTART_AFTER')
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

/**
 * CLI-START-STATUS-004 — a REFUSED save is published with its findings.
 *
 * GIVEN a watched `app.yaml` serving `REFUSED_BEFORE`
 * WHEN a save declares a component type AppSchema does not have, so the reload
 *      is refused and the last-good server keeps serving
 * THEN `status.json` reads `state: "rejected"` with `lastReload.outcome:
 *      "kept"`, a `phase` drawn from `load` | `preflight` | `boot`, and at
 *      least one finding carrying the offending `path` and a `message` — while
 *      the served HTML still shows `REFUSED_BEFORE`.
 *
 * ## This is the criterion the whole channel exists for
 *
 * Every other state here can be inferred, slowly and unreliably, by polling the
 * port. This one cannot: after a refused save the port answers 200 with a
 * perfectly good page, because the last-good config is still running. A caller
 * watching HTTP sees success. An AI that just rewrote the config and then
 * fetches the page is told, by the strongest signal available to it, that its
 * edit landed — when the opposite is true and its edit is sitting on disk
 * unread. `state` and `outcome` are two answers because they are two questions:
 * the SAVE failed (`kept` — nothing was stopped) and the INSTANCE is fine.
 *
 * ## Why the findings, and not just a message string
 *
 * The reader is a program. `path` is what an editor underlines and what an AI
 * re-opens; a prose sentence carrying the same information inside it has to be
 * parsed back out, and every consumer would parse it differently. The shape is
 * the one `sovrium validate --json` publishes (CLI-VALIDATE-039..042), so a
 * caller that asked and a caller that was told read the same vocabulary.
 */
async function expectRefusedSaveToBeRecorded(): Promise<void> {
  const project = await createProject(pageConfig('REFUSED_BEFORE'))
  try {
    const instance = await bootInstance(project.configPath, true)
    try {
      const before = await fetchBodyUntil(instance.url, 'REFUSED_BEFORE', 10_000)
      expect(before).toContain('REFUSED_BEFORE')

      await writeFile(project.configPath, refusedConfig(), 'utf-8')
      expect(
        await instance.waitForText('Sovrium refused this configuration', 60_000),
        `the save was never refused, so this run cannot say what a refusal publishes:\n${instance.output()}`
      ).toBe(true)

      // Control: the refusal cost nothing — the last-good server is still up.
      // This is also what makes the file's verdict non-obvious: HTTP says fine.
      const during = await fetchBody(instance.url)
      expect(
        during,
        `the refused save took the server down, so "the port answers but the edit was ` +
          `refused" — the situation under test — never happened`
      ).toContain('REFUSED_BEFORE')

      const status = await readStatusUntil(
        instance.lockDir,
        (s) => s.state === 'rejected',
        RELOAD_DEADLINE_MS
      )
      expect(
        status?.state,
        `status.json does not report the refusal: a caller polling it is told the instance is ` +
          `fine — which it is — and learns nothing about the save that was thrown away:\n` +
          `${JSON.stringify(status)}`
      ).toBe('rejected')
      expect(
        status?.lastReload?.outcome,
        `the refused save was not published as \`kept\`, so a caller cannot tell "your edit was ` +
          `refused and nothing was lost" from "your edit was refused and the server is down"`
      ).toBe('kept')
      expect(['load', 'preflight', 'boot']).toContain(status?.lastReload?.phase)

      const findings = status?.lastReload?.findings ?? []
      expect(
        findings.length,
        `the refusal was published with no findings, so the only machine-readable thing a ` +
          `caller learns is that SOMETHING was wrong:\n${JSON.stringify(status?.lastReload)}`
      ).toBeGreaterThan(0)
      const paths = findings.map((finding) => finding.path)
      expect(
        paths,
        `no finding names the offending path; published paths were ${JSON.stringify(paths)}`
      ).toContain('pages[0].components[0]')
      expect(findings.every((finding) => typeof finding.message === 'string')).toBe(true)
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

/**
 * CLI-START-STATUS-005 — a clean shutdown takes the status file with it.
 *
 * GIVEN a plain `sovrium start` whose `status.json` and lock file both exist
 * WHEN the process is sent SIGTERM and exits
 * THEN both files are gone.
 *
 * ## Why removal rather than a `"stopped"` record
 *
 * The lock file is unlinked on exit (`cleanupLockFileSync`). A status file that
 * outlived it would produce a window in which the OLDER channel says "no
 * instance" and the NEWER one says `serving` — and the reader this feature
 * exists for is the one reading the newer. An absent file is unambiguous and
 * cannot go stale.
 *
 * ## The control that makes a failure readable
 *
 * The lock file is asserted gone FIRST. Without that, a surviving `status.json`
 * would be ambiguous between "the shutdown path does not clean it up" and "the
 * shutdown never ran at all" — and only the first is a finding about this
 * feature.
 */
async function expectShutdownToRemoveStatus(): Promise<void> {
  const project = await createProject(pageConfig('Shutdown, serving'))
  try {
    const instance = await bootInstance(project.configPath, false)
    try {
      const status = await readStatusUntil(
        instance.lockDir,
        (s) => s.state === 'serving',
        RELOAD_DEADLINE_MS
      )
      expect(
        status,
        `no status.json was published at boot, so this run cannot say what shutdown does to it`
      ).toBeDefined()

      expect(await instance.stop('SIGTERM'), `the process did not exit within 15s of SIGTERM`).toBe(
        true
      )

      // Control: the shutdown path genuinely ran.
      expect(
        await readLock(instance.lockDir),
        `the lock file survived SIGTERM, so the shutdown path did not run and this says ` +
          `nothing about the status file`
      ).toBeUndefined()

      expect(
        await readStatus(instance.lockDir),
        `status.json outlived the instance that wrote it: the lock file says there is no ` +
          `server and the status file still says it is serving, and a supervisor believes the ` +
          `one that was written last`
      ).toBeUndefined()
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

/**
 * CLI-START-STATUS-006 — the published findings carry no config VALUE.
 *
 * GIVEN a watched `app.yaml` serving `SECRET_BEFORE`
 * WHEN a save writes `env:` as a mapping holding `sk_live_EXAMPLE`, so the
 *      reload is refused with the rejected value inside the decoder's message
 * THEN `status.json` still reads `state: "rejected"` with findings that name the
 *      expected type and the offending key — and the file's bytes do not contain
 *      the credential anywhere.
 *
 * ## Why this file is the sharpest case of the rule
 *
 * `status.json` is written to disk and left there for the lifetime of the
 * instance, in a directory `SOVRIUM_LOCK_DIR` may point anywhere — a project
 * folder that gets committed, a shared `/tmp`, a container volume, a synced
 * home directory. Every other channel is transient: the terminal scrolls, the
 * SSE frame is delivered and dropped, a `--json` run ends. This one persists,
 * and nothing about its name suggests it holds config values.
 *
 * ## Why the offending KEY still being named is asserted
 *
 * Stripping must remove the value, not the diagnosis. A finding reduced to
 * "something was wrong" would satisfy the absence assertion perfectly while
 * making the channel useless — and the shell's refused-save panel renders
 * exactly these findings. `env` and `Expected array` are the two halves a reader
 * needs: where to look, and what shape belongs there.
 *
 * ## Why the terminal is asserted to STILL echo it
 *
 * That is the deliberate half of the rule: the operator reading the terminal is
 * the person who wrote the file, and the value is the part they act on. It also
 * serves as this run's positive control — if the decoder stopped reporting input
 * altogether, the absence asserted below would prove nothing.
 */
async function expectRefusedSaveNotToPublishConfigValues(): Promise<void> {
  const project = await createProject(pageConfig('SECRET_BEFORE'))
  try {
    const instance = await bootInstance(project.configPath, true)
    try {
      const before = await fetchBodyUntil(instance.url, 'SECRET_BEFORE', 10_000)
      expect(before).toContain('SECRET_BEFORE')

      await writeFile(project.configPath, refusedConfigCarryingASecret(), 'utf-8')
      expect(
        await instance.waitForText('Sovrium refused this configuration', 60_000),
        `the save was never refused, so this run cannot say what a refusal publishes:\n${instance.output()}`
      ).toBe(true)

      // Control: the refusal cost nothing, so the situation under test — a
      // published verdict beside a perfectly healthy port — really happened.
      expect(await fetchBody(instance.url)).toContain('SECRET_BEFORE')

      // Control: the terminal still echoes the value. The operator reading it
      // wrote the file, and this is also what proves the decoder produced a
      // message containing the value at all.
      expect(
        instance.output(),
        `the terminal no longer echoes the rejected value, so the absence asserted below cannot ` +
          `distinguish "the status file stripped it" from "no message ever carried it" ` +
          `(reportInput in decode-app-config.ts)`
      ).toContain(LEAKED_SECRET)

      const status = await readStatusUntil(
        instance.lockDir,
        (s) => s.state === 'rejected',
        RELOAD_DEADLINE_MS
      )
      expect(
        status?.state,
        `status.json does not report the refusal, so this run says nothing about what it ` +
          `publishes:\n${JSON.stringify(status)}`
      ).toBe('rejected')

      const findings = status?.lastReload?.findings ?? []
      expect(
        findings.length,
        `the refusal was published with no findings, so their emptiness rather than any ` +
          `stripping would explain the absence below:\n${JSON.stringify(status?.lastReload)}`
      ).toBeGreaterThan(0)

      // AND: the diagnosis survives the strip — where to look, and what belongs.
      const messages = findings.map((finding) => String(finding.message ?? '')).join('\n')
      expect(
        messages,
        `the published findings no longer name the expected type:\n${messages}`
      ).toContain('Expected array')
      expect(
        messages,
        `the published findings no longer name the offending key, so the shell's refused-save ` +
          `panel can say that something is wrong and not where:\n${messages}`
      ).toContain('env')

      // THEN: the credential is nowhere in the file. Asserted on the RAW bytes
      // rather than on the parsed findings, because the value could equally
      // arrive through a future field and the promise is about the document.
      const raw = await readFile(join(instance.lockDir, 'status.json'), 'utf-8')
      expect(
        raw,
        `status.json persisted the config's own credential to disk, in a directory ` +
          `SOVRIUM_LOCK_DIR may point at a committed project folder or a synced home ` +
          `directory:\n${raw}`
      ).not.toContain(LEAKED_SECRET)
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

// ─── `sovrium reload` on a plain start (GitHub issue #147) ──────────────────

/** Run `sovrium reload` against the instance whose lock sits in `lockDir`. */
async function runReloadCommand(
  lockDir: string
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number | null }> {
  return captureCliCommand('reload', [], {
    env: { SOVRIUM_LOCK_DIR: lockDir },
    timeout: 150_000,
  })
}

/** The status document as it stands, read ONCE — no polling. */
async function readStatusNow(lockDir: string): Promise<StatusDocument | undefined> {
  return readStatus(lockDir)
}

/**
 * CLI-START-STATUS-007 — `sovrium reload` of a restart-class edit is published
 * before the command returns.
 *
 * GIVEN a one-page `app.yaml` started WITHOUT `--watch`, its boot status read
 * WHEN one edit adds a table and changes the text — `tables` is a restart key —
 *      and `sovrium reload` runs and exits 0
 * THEN `status.json`, read ONCE right after the command returned, already
 *      carries a higher `seq`, `lastReload.kind: "restart"` with `outcome:
 *      "success"`, and a `configHash` equal to the `X-Sovrium-Config` header —
 *      and the page serves the new text.
 *
 * ## Why the file is read once, not polled
 *
 * The command's success line is the promise under test: it may only be printed
 * once the server has published the outcome. A poll would let a command that
 * prints first and reloads later pass, which is what GitHub issue #147 reports
 * — `Configuration reloaded` over a `status.json` that never moved.
 */
async function expectReloadCommandRestartToBePublished(): Promise<void> {
  const project = await createProject(pageConfig('RELOAD_RESTART_BEFORE'))
  try {
    const instance = await bootInstance(project.configPath, false)
    try {
      const before = await readStatusUntil(
        instance.lockDir,
        (s) => s.state === 'serving',
        RELOAD_DEADLINE_MS
      )
      const seqBefore = typeof before?.seq === 'number' ? before.seq : -1
      expect(
        seqBefore,
        `no boot status was published:\n${JSON.stringify(before)}`
      ).toBeGreaterThanOrEqual(0)

      await writeFile(project.configPath, pageAndTableConfig('RELOAD_RESTART_AFTER'), 'utf-8')
      const reload = await runReloadCommand(instance.lockDir)
      expect(reload.exitCode, `${reload.stdout}\n${reload.stderr}`).toBe(0)

      const after = await readStatusNow(instance.lockDir)
      expect(
        typeof after?.seq === 'number' ? after.seq : -1,
        `\`sovrium reload\` returned success while status.json still describes the boot:\n` +
          `${JSON.stringify(after)}`
      ).toBeGreaterThan(seqBefore)
      expect(after?.state).toBe('serving')
      expect(
        after?.lastReload?.kind,
        `a reload that added a table was not published as a restart`
      ).toBe('restart')
      expect(after?.lastReload?.outcome).toBe('success')

      const header = await fetchConfigHeader(instance.url)
      expect(
        after?.configHash,
        `status.json and X-Sovrium-Config name different configurations after a reload`
      ).toBe(header)
      expect(after?.configHash).not.toBe(before?.configHash)

      const body = await fetchBody(instance.url)
      expect(body, `the reload was reported but the page still serves the old text`).toContain(
        'RELOAD_RESTART_AFTER'
      )
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

/**
 * CLI-START-STATUS-008 — `sovrium reload` of a hot edit is published as one.
 *
 * GIVEN a one-page `app.yaml` started WITHOUT `--watch`
 * WHEN only the page text changes and `sovrium reload` runs and exits 0
 * THEN `status.json`, read once, carries a higher `seq`,
 *      `lastReload.kind: "hot"`, `outcome: "success"`, a `configHash` equal to
 *      the header, and the page serves the new text.
 */
async function expectReloadCommandHotSwapToBePublished(): Promise<void> {
  const project = await createProject(pageConfig('RELOAD_HOT_BEFORE'))
  try {
    const instance = await bootInstance(project.configPath, false)
    try {
      const before = await readStatusUntil(
        instance.lockDir,
        (s) => s.state === 'serving',
        RELOAD_DEADLINE_MS
      )
      const seqBefore = typeof before?.seq === 'number' ? before.seq : -1
      expect(
        seqBefore,
        `no boot status was published:\n${JSON.stringify(before)}`
      ).toBeGreaterThanOrEqual(0)

      await writeFile(project.configPath, pageConfig('RELOAD_HOT_AFTER'), 'utf-8')
      const reload = await runReloadCommand(instance.lockDir)
      expect(reload.exitCode, `${reload.stdout}\n${reload.stderr}`).toBe(0)

      const after = await readStatusNow(instance.lockDir)
      expect(
        typeof after?.seq === 'number' ? after.seq : -1,
        `\`sovrium reload\` returned success while status.json still describes the boot:\n` +
          `${JSON.stringify(after)}`
      ).toBeGreaterThan(seqBefore)
      expect(after?.lastReload?.kind, `a render-only reload was not published as hot`).toBe('hot')
      expect(after?.lastReload?.outcome).toBe('success')
      expect(after?.configHash).toBe(await fetchConfigHeader(instance.url))
      expect(await fetchBody(instance.url)).toContain('RELOAD_HOT_AFTER')
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

/**
 * CLI-START-STATUS-009 — a refused `sovrium reload` is published, and costs nothing.
 *
 * GIVEN a one-page `app.yaml` started WITHOUT `--watch`, serving
 *       `RELOAD_REFUSED_BEFORE`
 * WHEN the file declares a component type AppSchema does not have and
 *      `sovrium reload` runs
 * THEN the command exits 1 saying nothing was reloaded; `status.json` reads
 *      `state: "rejected"`, `lastReload.outcome: "kept"`, with a finding naming
 *      `pages[0].components[0]`; its `configHash` still equals the header; and
 *      the page still serves the old text.
 *
 * ## Why the refusal has to reach the file
 *
 * The reader of `status.json` did not run the command — it is the shell or the
 * AI in another process. A refusal printed only to the terminal of whoever ran
 * `reload` leaves every other reader with `serving` and an edit on disk that
 * was never applied.
 */
async function expectRefusedReloadCommandToBePublished(): Promise<void> {
  const project = await createProject(pageConfig('RELOAD_REFUSED_BEFORE'))
  try {
    const instance = await bootInstance(project.configPath, false)
    try {
      expect(await fetchBodyUntil(instance.url, 'RELOAD_REFUSED_BEFORE', 10_000)).toContain(
        'RELOAD_REFUSED_BEFORE'
      )

      await writeFile(project.configPath, refusedConfig(), 'utf-8')
      const reload = await runReloadCommand(instance.lockDir)

      // Control: the refusal itself — the command says so and exits 1.
      expect(reload.exitCode).toBe(1)
      expect(reload.stderr).toContain('nothing was reloaded')

      const status = await readStatusNow(instance.lockDir)
      expect(
        status?.state,
        `a refused reload left status.json at \`serving\`, so a reader that did not run ` +
          `the command is told nothing was refused:\n${JSON.stringify(status)}`
      ).toBe('rejected')
      expect(status?.lastReload?.outcome).toBe('kept')
      const paths = (status?.lastReload?.findings ?? []).map((finding) => finding.path)
      expect(paths, `published finding paths: ${JSON.stringify(paths)}`).toContain(
        'pages[0].components[0]'
      )
      expect(status?.configHash).toBe(await fetchConfigHeader(instance.url))
      expect(await fetchBody(instance.url)).toContain('RELOAD_REFUSED_BEFORE')
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

/**
 * CLI-START-STATUS-010 — a successful reload says what changed, in the app's words.
 *
 * GIVEN a watched `app.yaml` serving `SUMMARY_BEFORE` and declaring no tables
 * WHEN one save adds the leads, a kind of thing the app tracks
 * THEN `status.json`'s `lastReload` carries a `summary` of at most 500 bytes that
 *      names the leads, and that never says `tables:` or a YAML path: the line an
 *      assistant relays to a person who does not read configuration.
 */
async function expectReloadToBeSummarised(): Promise<void> {
  const project = await createProject(pageConfig('SUMMARY_BEFORE'))
  try {
    const instance = await bootInstance(project.configPath, true)
    try {
      expect(await fetchBodyUntil(instance.url, 'SUMMARY_BEFORE', 10_000)).toContain(
        'SUMMARY_BEFORE'
      )

      await writeFile(project.configPath, pageAndTableConfig('SUMMARY_AFTER'), 'utf-8')
      expect(
        await instance.waitForText('[watch] Server reloaded', 90_000),
        `the reload never completed:\n${instance.output()}`
      ).toBe(true)

      // Control: the reload is recorded as a success at all.
      const status = await readStatusUntil(
        instance.lockDir,
        (s) => s.lastReload?.outcome === 'success',
        RELOAD_DEADLINE_MS
      )
      expect(status?.lastReload?.outcome).toBe('success')

      const summary = status?.lastReload?.summary
      expect(
        typeof summary,
        `a successful reload published no summary of what changed:\n${JSON.stringify(status)}`
      ).toBe('string')
      expect(Buffer.byteLength(String(summary), 'utf-8')).toBeLessThanOrEqual(500)
      expect(String(summary)).toMatch(/leads/i)
      expect(String(summary)).not.toMatch(/tables:|tables\[/)
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

/** The verdict of the save just made: the first record whose instant is not `after`. */
async function verdictAfter(lockDir: string, after: unknown): Promise<StatusDocument | undefined> {
  return readStatusUntil(
    lockDir,
    (s) => s.lastReload !== undefined && s.lastReload.at !== after,
    RELOAD_DEADLINE_MS
  )
}

/**
 * CLI-START-STATUS-011 — a reload says which version of the files it read.
 *
 * GIVEN a watched `app.yaml`
 * WHEN it is saved with a new text, then with a component type AppSchema does not
 *      have, then with the text of the first save again
 * THEN each record carries `lastReload.graphHash`: another one for the refused
 *      save, and for the third the very one of the first, since the files say the
 *      same again. Every field an older reader knows is still there, unchanged.
 *
 * The third save is what makes the value usable: a program that wrote a change
 * recognises the reload that read it by comparing, never by being first.
 */
async function expectReloadToSayWhatItRead(): Promise<void> {
  const project = await createProject(pageConfig('READ_BEFORE'))
  try {
    const instance = await bootInstance(project.configPath, true)
    try {
      const boot = await readStatusUntil(
        instance.lockDir,
        (s) => s.state === 'serving',
        RELOAD_DEADLINE_MS
      )
      expect(boot?.lastReload).toBeUndefined()

      await writeFile(project.configPath, pageConfig('READ_AFTER'), 'utf-8')
      const taken = await verdictAfter(instance.lockDir, undefined)
      expect(taken?.lastReload?.outcome).toBe('success')

      await writeFile(project.configPath, refusedConfig(), 'utf-8')
      const refused = await verdictAfter(instance.lockDir, taken?.lastReload?.at)
      expect(refused?.lastReload?.outcome).toBe('kept')

      await writeFile(project.configPath, pageConfig('READ_AFTER'), 'utf-8')
      const again = await verdictAfter(instance.lockDir, refused?.lastReload?.at)
      expect(again?.lastReload?.outcome).toBe('success')

      // What a reader of an older version knows is where it was, as it was.
      for (const status of [taken, refused, again]) {
        expect(typeof status?.seq).toBe('number')
        expect(typeof status?.pid).toBe('number')
        expect(typeof status?.port).toBe('number')
        expect(typeof status?.configHash).toBe('string')
        expect(typeof status?.lastReload?.at).toBe('string')
        expect(typeof status?.lastReload?.durationMs).toBe('number')
        expect(Array.isArray(status?.lastReload?.findings)).toBe(true)
      }

      expect(
        String(taken?.lastReload?.graphHash),
        `the reload does not say what it read:\n${JSON.stringify(taken)}`
      ).toMatch(/^[0-9a-f]{12,64}$/)
      expect(String(refused?.lastReload?.graphHash)).toMatch(/^[0-9a-f]{12,64}$/)
      expect(refused?.lastReload?.graphHash).not.toBe(taken?.lastReload?.graphHash)
      expect(again?.lastReload?.graphHash).toBe(taken?.lastReload?.graphHash)
    } finally {
      await instance.cleanup()
    }
  } finally {
    await project.dispose()
  }
}

test.describe('US-CLI-STARTING-SERVER-STATUS-FILE: the instance publishes a machine-readable status', () => {
  test(
    'CLI-START-STATUS-001: a plain start publishes state, pid, port and config hash beside the lock file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a one-page `app.yaml` started WITHOUT `--watch` on the port it bound,
      //        with `SOVRIUM_LOCK_DIR` pointing at an empty directory.
      // WHEN: the server is serving.
      // THEN: `<lockDir>/status.json` reads `state: "serving"` and its pid,
      //       port, configHash and configPath each agree with an independent
      //       witness (the lock file, the bound port, `X-Sovrium-Config`, the
      //       absolute config path).
      await expectPlainStartToPublishStatus()
    }
  )

  test(
    'CLI-START-STATUS-002: a hot save advances seq and records kind hot with outcome success',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a watched `app.yaml` serving HOT_BEFORE whose status.json was read.
      // WHEN: only the page text changes — the render-only edit that takes the
      //       in-place hot-swap path.
      // THEN: status.json is `serving` again with a higher `seq`, a configHash
      //       that changed and still matches `X-Sovrium-Config`, and a
      //       `lastReload` of `kind: hot`, `outcome: success`.
      await expectHotSaveToBeRecorded()
    }
  )

  test(
    'CLI-START-STATUS-003: a restart-class save records kind restart, and the published port still answers',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: a watched `app.yaml` serving RESTART_BEFORE and declaring no tables.
      // WHEN: one save adds a table and changes the text — `tables` is a restart
      //       key, so the listener is torn down and rebound.
      // THEN: status.json reads `lastReload.kind: restart` with
      //       `outcome: success`, `state: serving`, and the port it publishes
      //       answers with the new content.
      await expectRestartSaveToBeRecorded()
    }
  )

  test(
    'CLI-START-STATUS-004: a refused save is published as rejected/kept with the offending path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a watched `app.yaml` serving REFUSED_BEFORE.
      // WHEN: a save declares a component type AppSchema does not have, so the
      //       reload is refused and the last-good server keeps serving — the
      //       case where HTTP says "fine" and the edit was thrown away.
      // THEN: status.json reads `state: rejected`, `lastReload.outcome: kept`,
      //       a `phase`, and a finding naming `pages[0].components[0]`.
      await expectRefusedSaveToBeRecorded()
    }
  )

  test(
    'CLI-START-STATUS-005: a clean shutdown removes status.json alongside the lock file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a plain `sovrium start` whose status.json and lock file exist.
      // WHEN: the process is sent SIGTERM and exits.
      // THEN: the lock file is gone (the control proving shutdown ran) and so
      //       is status.json — the two channels never disagree about whether
      //       an instance exists.
      await expectShutdownToRemoveStatus()
    }
  )

  test(
    'CLI-START-STATUS-006: a refused save publishes the offending key and expected type, never the value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a watched `app.yaml` serving SECRET_BEFORE.
      // WHEN: a save writes `env:` as a mapping holding `sk_live_EXAMPLE`, so
      //       the reload is refused with the value inside the decoder's message.
      // THEN: status.json still reads `rejected` with findings naming
      //       `Expected array` and `env`, the terminal still echoes the value
      //       (the control), and the file's bytes do not contain it.
      await expectRefusedSaveNotToPublishConfigValues()
    }
  )

  test(
    'CLI-START-STATUS-007: a reload command of a restart-class edit on a plain start is published before the command returns',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a one-page `app.yaml` started WITHOUT `--watch`, its boot status read.
      // WHEN: one edit adds a table (a restart key) and changes the text, and
      //       `sovrium reload` runs and exits 0.
      // THEN: status.json, read once right after, has a higher `seq`,
      //       `lastReload.kind: restart`, `outcome: success`, a configHash equal
      //       to `X-Sovrium-Config`, and the page serves the new text.
      await expectReloadCommandRestartToBePublished()
    }
  )

  test(
    'CLI-START-STATUS-008: a reload command of a hot edit on a plain start records kind hot before the command returns',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a one-page `app.yaml` started WITHOUT `--watch`.
      // WHEN: only the page text changes and `sovrium reload` runs and exits 0.
      // THEN: status.json, read once, has a higher `seq`, `lastReload.kind: hot`,
      //       `outcome: success`, a configHash equal to the header, and the page
      //       serves the new text.
      await expectReloadCommandHotSwapToBePublished()
    }
  )

  test(
    'CLI-START-STATUS-009: a refused reload command is published as rejected/kept while the old config keeps serving',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a one-page `app.yaml` started WITHOUT `--watch`, serving the old text.
      // WHEN: the file declares an unknown component type and `sovrium reload` runs.
      // THEN: the command exits 1 saying nothing was reloaded; status.json reads
      //       `rejected` / `kept` with a finding at `pages[0].components[0]` and a
      //       configHash equal to the header; the page still serves the old text.
      await expectRefusedReloadCommandToBePublished()
    }
  )

  test(
    "CLI-START-STATUS-010: a successful reload publishes a summary of what changed, in the app's words, within 500 bytes",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: a watched `app.yaml` serving SUMMARY_BEFORE and declaring no tables.
      // WHEN: one save adds the leads.
      // THEN: `lastReload.summary` names the leads within 500 bytes, never a YAML path.
      await expectReloadToBeSummarised()
    }
  )

  test(
    'CLI-START-STATUS-011: a reload publishes which version of the files it read, applied or refused, beside every field an older reader knows',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: a watched `app.yaml` serving READ_BEFORE.
      // WHEN: it is saved with READ_AFTER, then a refused text, then READ_AFTER again.
      // THEN: each record carries `lastReload.graphHash`: another one for the
      //       refused save, the first one again for the third; and `seq`, `pid`,
      //       `port`, `configHash`, `at`, `durationMs` and `findings` are unchanged.
      await expectReloadToSayWhatItRead()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE integration test walking the published lifecycle as test.step() sections.
  // Each step spawns a cold `bun run src/cli/index.ts start`, so the budget is a
  // SAFETY budget for the spawn cycles below (most of them with a reload), not a target.
  // ============================================================================
  test(
    'CLI-STARTING-SERVER-STATUS-FILE-REGRESSION: an instance publishes boot, both reload paths, a refusal and its own shutdown',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(720_000)

      await test.step('CLI-START-STATUS-001: a plain start publishes state, pid, port and config hash', async () => {
        await expectPlainStartToPublishStatus()
      })

      await test.step('CLI-START-STATUS-002: a hot save advances seq and records kind hot', async () => {
        await expectHotSaveToBeRecorded()
      })

      await test.step('CLI-START-STATUS-003: a restart-class save records kind restart on a port that answers', async () => {
        await expectRestartSaveToBeRecorded()
      })

      await test.step('CLI-START-STATUS-004: a refused save is published as rejected/kept with findings', async () => {
        await expectRefusedSaveToBeRecorded()
      })

      await test.step('CLI-START-STATUS-005: a clean shutdown removes status.json with the lock file', async () => {
        await expectShutdownToRemoveStatus()
      })

      {
        await test.step('CLI-STARTING-SERVER-STATUS-FILE-REGRESSION-2: a refused save is published without the config value that caused it — CLI-START-STATUS-006: the published findings name the key and the expected type, not the credential', async () => {
          await expectRefusedSaveNotToPublishConfigValues()
        })
      }

      // ── `sovrium reload` on a plain start
      await test.step('CLI-STARTING-SERVER-STATUS-FILE-REGRESSION-3: a reload command on a plain start is published, applied or refused, before it returns — CLI-START-STATUS-007: a restart-class reload command is published before it returns', async () => {
        await expectReloadCommandRestartToBePublished()
      })

      await test.step('CLI-START-STATUS-008: a hot reload command records kind hot before it returns', async () => {
        await expectReloadCommandHotSwapToBePublished()
      })

      await test.step('CLI-START-STATUS-009: a refused reload command is published as rejected/kept', async () => {
        await expectRefusedReloadCommandToBePublished()
      })

      await test.step("CLI-START-STATUS-010: a successful reload publishes what changed in the app's words, within 500 bytes", async () => {
        await expectReloadToBeSummarised()
      })

      await test.step('CLI-START-STATUS-011: a reload publishes which version of the files it read, beside every field known before', async () => {
        await expectReloadToSayWhatItRead()
      })
    }
  )
})
