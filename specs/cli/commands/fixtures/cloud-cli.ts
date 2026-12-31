/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import type { AddressInfo } from 'node:net'

/**
 * Helpers shared by the `sovrium login` and `sovrium deploy` specs.
 *
 * Both commands talk to a stub cloud booted by the spec on loopback. Sovrium's
 * outbound guard refuses private and loopback hosts, and `--host` refuses plain
 * `http` to a public host; `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` is the existing
 * "I accept a non-public target" switch that makes a loopback host reachable
 * over `http`, exactly as the `init --from-url` specs use it. Every run passes
 * it explicitly rather than relying on the harness setting it globally.
 *
 * Every run also gets its OWN home directory, so `~/.sovrium/credentials.json`
 * is never the developer's real file.
 */

export const LOOPBACK_OPT_IN = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' } as const

/** The stored sign-in, exactly as `sovrium login` writes it. */
export interface StoredCredentials {
  readonly host: string
  readonly apiKey: string
  readonly keyId: string
  readonly createdAt: string
}

/** A throwaway home directory standing in for `~`. */
export const makeHome = (): Promise<string> => mkdtemp(join(tmpdir(), 'sovrium-cli-home-'))

export const removeHome = (home: string): Promise<void> =>
  rm(home, { recursive: true, force: true })

/** `<home>/.sovrium/credentials.json` — where the sign-in lives. */
export const credentialsPathIn = (home: string): string =>
  join(home, '.sovrium', 'credentials.json')

/**
 * Write a sign-in as `sovrium login` would: owner read/write only. A spec of
 * `deploy` writes it directly so it does not depend on `login` working.
 */
export const writeCredentials = async (
  home: string,
  credentials: StoredCredentials,
  mode = 0o600
): Promise<string> => {
  const path = credentialsPathIn(home)
  await mkdir(join(home, '.sovrium'), { recursive: true })
  await writeFile(path, `${JSON.stringify(credentials, undefined, 2)}\n`, { mode })
  await chmod(path, mode)
  return path
}

/** Permission bits of a file, e.g. `0o600`. */
export const permissionBitsOf = async (path: string): Promise<number> =>
  (await stat(path)).mode & 0o777

/** The finished run of a CLI command. */
export interface CliRun {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
}

/** A CLI command still running, whose output can be awaited line by line. */
export interface RunningCli {
  /** Resolve with the first match of `pattern` in stdout+stderr, or reject after `timeoutMs`. */
  readonly waitForOutput: (pattern: RegExp, timeoutMs?: number) => Promise<RegExpMatchArray>
  /** Everything printed so far. */
  readonly output: () => string
  /** Resolves when the process exits (or is killed after `timeoutMs` of the start options). */
  readonly exited: Promise<CliRun>
  readonly kill: () => void
}

/**
 * Start `sovrium <subcommand> <args…>` — the compiled binary when
 * `SOVRIUM_E2E_BINARY` names one, the source otherwise (`sovriumArgv`) — and
 * keep reading its output while it runs — what a spec of an interactive command needs: `login`
 * prints a code and waits for someone to approve it, `deploy` prints each state
 * the deployment moves through while the test plays the host's worker.
 */
export const startCli = (
  subcommand: string,
  args: readonly string[],
  options: {
    readonly env?: Readonly<Record<string, string>>
    readonly cwd?: string
    readonly timeoutMs?: number
  } = {}
): RunningCli => {
  const child = spawn(...sovriumArgv([subcommand, ...args]), {
    env: { ...process.env, ...options.env },
    stdio: 'pipe',
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  })
  let stdout = ''
  let stderr = ''
  const waiters: Array<() => void> = []
  const notify = () => waiters.splice(0).forEach((wake) => wake())
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk
    notify()
  })
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk
    notify()
  })

  const exited = new Promise<CliRun>((resolve, reject) => {
    const watchdog = setTimeout(() => child.kill(), options.timeoutMs ?? 120_000)
    child.on('error', (error) => {
      clearTimeout(watchdog)
      reject(error)
    })
    child.on('exit', (code) => {
      clearTimeout(watchdog)
      notify()
      resolve({ stdout, stderr, exitCode: code })
    })
  })

  const waitForOutput = (pattern: RegExp, timeoutMs = 30_000): Promise<RegExpMatchArray> =>
    new Promise((resolve, reject) => {
      const deadline = setTimeout(
        () =>
          reject(
            new Error(
              `Timed out after ${timeoutMs}ms waiting for ${pattern} in:\n${stdout}\n${stderr}`
            )
          ),
        timeoutMs
      )
      const check = () => {
        const match = `${stdout}\n${stderr}`.match(pattern)
        if (match !== null) {
          clearTimeout(deadline)
          resolve(match)
          return
        }
        if (child.exitCode !== null) {
          clearTimeout(deadline)
          reject(
            new Error(
              `The command exited (${child.exitCode}) before printing ${pattern}:\n${stdout}\n${stderr}`
            )
          )
          return
        }
        waiters.push(check)
      }
      check()
    })

  return {
    waitForOutput,
    output: () => `${stdout}\n${stderr}`,
    exited,
    kill: () => child.kill(),
  }
}

// ============================================================================
// Loopback sign-in — the browser the CLI launches, and an older cloud
// ============================================================================

/**
 * Signals that make `sovrium login` fall back to the code flow because the
 * machine has no browser of its own (an SSH session). Every loopback run
 * clears them explicitly — `startCli` inherits the harness environment, and a
 * runner reached over SSH would otherwise turn a loopback spec into a
 * code-flow one. An empty value counts as unset.
 */
export const NO_REMOTE_SESSION = { SSH_CONNECTION: '', SSH_CLIENT: '', SSH_TTY: '' } as const

/**
 * Pins the code flow for a spec that is about the code flow itself: with
 * `BROWSER=none` the command never tries to open anything, and never starts a
 * loopback listener.
 */
export const NO_BROWSER = { BROWSER: 'none' } as const

/** A stand-in for the person's browser, as `BROWSER` names it. */
export interface BrowserStub {
  /** The environment that makes the CLI launch this stub instead of a real browser. */
  readonly env: Readonly<Record<string, string>>
  /** Every URL the CLI asked the browser to open, in order. */
  readonly openedUrls: () => Promise<readonly string[]>
  /** Resolve with the first URL the CLI opens, or reject after `timeoutMs`. */
  readonly waitForOpenedUrl: (timeoutMs?: number) => Promise<string>
}

/**
 * Write an executable `BROWSER` stub into `home`. `BROWSER` names a command the
 * CLI runs with the page to open as its last argument; this one records the
 * page instead of opening it. The spec then plays the browser itself — its
 * signed-in `page` reads and decides the request, then navigates to where the
 * cloud sends it, which is the CLI's own loopback listener.
 */
export const writeBrowserStub = async (home: string): Promise<BrowserStub> => {
  const log = join(home, 'browser-opened.log')
  const script = join(home, 'browser-stub.sh')
  await writeFile(script, `#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\n`, { mode: 0o755 })
  await chmod(script, 0o755)
  const openedUrls = async (): Promise<readonly string[]> => {
    try {
      return (await readFile(log, 'utf8')).split('\n').filter((line) => line !== '')
    } catch {
      return []
    }
  }
  const waitForOpenedUrl = async (timeoutMs = 30_000): Promise<string> => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const [first] = await openedUrls()
      if (first !== undefined) return first
      if (Date.now() > deadline) {
        throw new Error(`The CLI opened no page within ${timeoutMs}ms (BROWSER=${script})`)
      }
      await new Promise((wake) => setTimeout(wake, 100))
    }
  }
  return { env: { BROWSER: script }, openedUrls, waitForOpenedUrl }
}

/** The header a cloud sets when it accepted the CLI's loopback `redirect_uri`. */
export const DEVICE_RETURN_HEADER = 'sovrium-device-return'

/** A cloud released before the loopback return, standing in front of a real one. */
export interface OlderCloud {
  readonly origin: string
  readonly close: () => Promise<void>
}

/**
 * Put a proxy in front of `target` that behaves like a cloud released before
 * the loopback return: it drops the `redirect_uri` and `device_name` it does
 * not know from `POST /api/auth/device/code`, exactly as an older server
 * ignores unknown fields, and it never sends the capability header. Every
 * other request passes through unchanged.
 */
export const startOlderCloud = async (target: string): Promise<OlderCloud> => {
  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = []
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
    incoming.on('end', () => {
      void (async () => {
        const path = incoming.url ?? '/'
        const raw = Buffer.concat(chunks)
        const body =
          incoming.method === 'POST' && path.startsWith('/api/auth/device/code')
            ? JSON.stringify(
                Object.fromEntries(
                  Object.entries(JSON.parse(raw.toString('utf8') || '{}') as object).filter(
                    ([field]) => field !== 'redirect_uri' && field !== 'device_name'
                  )
                )
              )
            : raw
        const headers = Object.fromEntries(
          Object.entries(incoming.headers)
            .filter(([name]) => !['host', 'content-length', 'connection'].includes(name))
            .map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : (value ?? '')])
        )
        const answer = await fetch(new URL(path, target), {
          method: incoming.method ?? 'GET',
          headers,
          redirect: 'manual',
          ...(incoming.method === 'GET' || incoming.method === 'HEAD' ? {} : { body }),
        })
        const passed: Array<[string, string]> = []
        answer.headers.forEach((value, name) => {
          if (
            ![
              DEVICE_RETURN_HEADER,
              'content-length',
              'content-encoding',
              'transfer-encoding',
              'set-cookie',
            ].includes(name)
          ) {
            passed.push([name, value])
          }
        })
        for (const cookie of answer.headers.getSetCookie()) passed.push(['set-cookie', cookie])
        outgoing.writeHead(answer.status, passed)
        outgoing.end(Buffer.from(await answer.arrayBuffer()))
      })().catch((error: unknown) => {
        outgoing.writeHead(502)
        outgoing.end(String(error))
      })
    })
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((done) => server.close(() => done())),
  }
}
