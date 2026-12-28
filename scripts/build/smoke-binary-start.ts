#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Start a COMPILED `sovrium` binary on a small app and prove the app works.
 *
 * `--version`, `init` and `validate` never open the database, so a binary that
 * cannot start one passes all three: 0.51.0's Windows binary was published
 * that way. Its SQLite reads run in an embedded worker file the engine did not
 * find on Windows, and every `sovrium start` on the default database failed.
 *
 * So this starts the binary the way a person does, in a new folder with no
 * database configured, and asks five things of it:
 *
 *  1. `--version` answers without loading the folder's `bunfig.toml`;
 *  2. `GET /api/health` answers 200;
 *  3. the app's one page answers 200 with its own text;
 *  4. an automation runs its code step and answers with the step's result.
 *     Code steps run in an embedded worker too, a different one, so a healthy
 *     server does not prove them;
 *  5. that answer carries a value only the folder's `.env` holds.
 *
 * Requests go to `localhost`, never `127.0.0.1`: that is the name the server
 * binds, and on some machines it is IPv6 only.
 *
 * The server's log is printed on a failure. The process is stopped by its own
 * handle, never by name.
 *
 * Usage: bun run scripts/build/smoke-binary-start.ts --exe ./sovrium-windows-x64.exe
 *
 * Exit codes: 0 the app works, 1 it does not (the reason and the log on stderr).
 */

import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const DEFAULT_READY_TIMEOUT_MS = 120_000
const REQUEST_TIMEOUT_MS = 30_000
const EXIT_TIMEOUT_MS = 15_000
const POLL_MS = 250

const PAGE_TEXT = 'Start check page'
const DOTENV_NAME = 'START_CHECK_NOTE'
const DOTENV_VALUE = 'read-from-the-dotenv-file'
const PRELOAD_MARKER = 'start-check-bunfig-was-loaded'

/**
 * The files beside the app: a `.env` the binary loads at start, and a
 * `bunfig.toml` it does not. Loading the second would print the marker.
 */
export const START_CHECK_FILES: Readonly<Record<string, string>> = {
  '.env': `${DOTENV_NAME}=${DOTENV_VALUE}\n`,
  'bunfig.toml': 'preload = ["./start-check-preload.js"]\n',
  'start-check-preload.js': `console.log('${PRELOAD_MARKER}')\n`,
}

/**
 * The app under test: one page, and one automation whose answer needs its code
 * step and a variable of the folder's `.env`.
 */
export const START_CHECK_APP = `name: start-check
env:
  - key: ${DOTENV_NAME}
    required: false
pages:
  - name: home
    path: /
    components:
      - type: text
        content: ${PAGE_TEXT}
automations:
  - name: start-check
    trigger: { type: webhook, method: POST }
    actions:
      - name: double
        type: code
        operator: runTypescript
        props:
          inputData: { value: '{{trigger.data.body.value}}' }
          code: |
            async function execute(context) {
              return { doubled: Number(context.inputData.value) * 2 }
            }
      - name: answer
        type: webhook
        operator: response
        props: { status: 200, body: { doubled: '{{double.result.doubled}}', note: $env.${DOTENV_NAME} } }
`

export interface StartCheckOptions {
  readonly exe: string
  readonly readyTimeoutMs: number
}

export interface StartCheckResult {
  /** What passed, in order, one line each. */
  readonly passed: readonly string[]
  /** Why the binary is refused; absent when every check passed. */
  readonly failure?: string
  /** Everything the server printed. */
  readonly log: string
}

export const parseArgs = (args: readonly string[]): StartCheckOptions => {
  const valueOf = (name: string): string | undefined => {
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
  }
  const exe = valueOf('--exe')
  if (!exe) throw new Error('pass --exe <path to the compiled binary>')
  const timeout = Number(valueOf('--ready-timeout-ms'))
  return {
    exe: resolve(exe),
    readyTimeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_READY_TIMEOUT_MS,
  }
}

/**
 * The caller's environment without what would change the app under test: a
 * database address, any other Sovrium setting, `NODE_ENV`. The point is the
 * default start, on SQLite.
 */
export const startEnv = (
  base: Readonly<Record<string, string | undefined>>,
  port: number
): Record<string, string> => {
  const kept = Object.entries(base).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined &&
      !/^(DATABASE_|SOVRIUM_|START_CHECK_|NODE_ENV$|HOST$|PORT$)/.test(entry[0])
  )
  return { ...Object.fromEntries(kept), PORT: String(port) }
}

const freePort = (): Promise<number> =>
  new Promise((done, fail) => {
    const server = createServer()
    server.once('error', fail)
    server.listen(0, 'localhost', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => done(port))
    })
  })

const request = async (
  url: string,
  init: RequestInit = {}
): Promise<{ readonly status: number; readonly body: string }> => {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  return { status: response.status, body: await response.text() }
}

const short = (text: string): string => (text.length > 300 ? `${text.slice(0, 300)}…` : text)

const checkPage = async (origin: string): Promise<string | undefined> => {
  const page = await request(`${origin}/`)
  if (page.status === 200 && page.body.includes(PAGE_TEXT)) return undefined
  return `the page answered ${page.status} without its own text: ${short(page.body)}`
}

const checkVersion = async (
  exe: string,
  cwd: string,
  timeoutMs: number
): Promise<string | undefined> => {
  const child = Bun.spawn([exe, '--version'], {
    cwd,
    env: startEnv(process.env, 0),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: timeoutMs,
  })
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  const printed = `${out}${err}`
  if (printed.includes(PRELOAD_MARKER)) return 'it loaded the bunfig.toml of the folder it ran in'
  if (code === 0 && /\d+\.\d+\.\d+/.test(out)) return undefined
  return `--version ended with ${child.signalCode ?? `code ${code}`}: ${short(printed)}`
}

const callAutomation = (origin: string) =>
  request(`${origin}/api/automations/start-check/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ value: 21 }),
  })

const checkDotenv = async (origin: string): Promise<string | undefined> => {
  const run = await callAutomation(origin)
  if (run.status === 200 && run.body.includes(DOTENV_VALUE)) return undefined
  return `the .env of the folder it ran in was not loaded: ${run.status} ${short(run.body)}`
}

const checkCodeStep = async (origin: string): Promise<string | undefined> => {
  const run = await callAutomation(origin)
  if (run.status === 200 && /"doubled":\s*42\b/.test(run.body)) return undefined
  return `the automation's code step did not answer 42: ${run.status} ${short(run.body)}`
}

const removeFolder = (dir: string): void => {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    // Windows may hold the database file a moment after the exit.
  }
}

/** Start the binary, run every check, stop it. Never throws for a bad binary. */
export const checkBinaryStart = async (options: StartCheckOptions): Promise<StartCheckResult> => {
  const passed: string[] = []
  if (!existsSync(options.exe)) return { passed, failure: `no binary at ${options.exe}`, log: '' }

  const dir = mkdtempSync(join(tmpdir(), 'sovrium-start-check-'))
  const logPath = join(dir, 'server.log')
  writeFileSync(join(dir, 'app.yaml'), START_CHECK_APP)
  for (const [name, text] of Object.entries(START_CHECK_FILES)) writeFileSync(join(dir, name), text)
  const version = await checkVersion(options.exe, dir, options.readyTimeoutMs).catch(String)
  if (version !== undefined) {
    removeFolder(dir)
    return { passed, failure: version, log: '' }
  }
  passed.push('--version answers and leaves bunfig.toml alone')
  const log = openSync(logPath, 'a')
  const port = await freePort()
  const origin = `http://localhost:${port}`

  // Both streams go to ONE open file rather than to pipes: nothing has to drain
  // it, and the log is complete whenever the process stops.
  const child = Bun.spawn([options.exe, 'start', 'app.yaml'], {
    cwd: dir,
    env: startEnv(process.env, port),
    stdin: 'ignore',
    stdout: log,
    stderr: log,
  })

  const ready = async (): Promise<string | undefined> => {
    const deadline = Date.now() + options.readyTimeoutMs
    let last = 'nothing answered'
    while (Date.now() < deadline) {
      if (child.exitCode !== null) return `the server exited with code ${child.exitCode}`
      if (child.signalCode !== null) return `the server was killed by ${child.signalCode}`
      try {
        const health = await request(`${origin}/api/health`)
        if (health.status === 200) return undefined
        last = `${health.status} ${short(health.body)}`
      } catch {
        // Not listening yet.
      }
      await Bun.sleep(POLL_MS)
    }
    return `/api/health gave no 200 in ${options.readyTimeoutMs} ms (last: ${last})`
  }

  const checks: readonly (readonly [string, () => Promise<string | undefined>])[] = [
    ['/api/health answers 200', ready],
    ['the page answers 200 with its text', () => checkPage(origin)],
    ['an automation ran its code step', () => checkCodeStep(origin)],
    ['the .env of its folder is loaded', () => checkDotenv(origin)],
  ]

  let failure: string | undefined
  try {
    for (const [name, check] of checks) {
      failure = await check().catch((error: unknown) => `${name}: ${String(error)}`)
      if (failure !== undefined) break
      passed.push(name)
    }
  } finally {
    child.kill()
    await Promise.race([child.exited, Bun.sleep(EXIT_TIMEOUT_MS)])
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    closeSync(log)
  }

  const printed = readFileSync(logPath, 'utf8')
  removeFolder(dir)
  return failure === undefined ? { passed, log: printed } : { passed, failure, log: printed }
}

if (import.meta.main) {
  const options = parseArgs(Bun.argv.slice(2))
  const result = await checkBinaryStart(options)
  for (const line of result.passed) process.stdout.write(`OK: ${line}\n`)
  if (result.failure !== undefined) {
    process.stderr.write(`FAIL: ${options.exe}: ${result.failure}\n`)
    process.stderr.write(`The server's log:\n${result.log || '(empty)'}\n`)
  }
  process.exit(result.failure === undefined ? 0 : 1)
}
