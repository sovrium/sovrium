/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Readiness of a spawned test helper, bounded by the WALL CLOCK.
 *
 * A budget that counts ATTEMPTS does not bound a wait: a probe whose connection neither
 * opens nor is refused (a peer's stalled listener holding the same port number on IPv4)
 * never returns, so the first attempt never ends. Here every probe is aborted after
 * `probeTimeoutMs`, the whole wait has one deadline, and on expiry the child is killed
 * and the run fails with a sentence naming the helper, the address and the budget.
 */

import { cpus, loadavg } from 'node:os'

/** What a helper announces on stdout once it has bound: its port and its instance id. */
export interface MockAnnouncement {
  readonly port: number
  readonly instanceId: string
}

/** A helper that did not become ready within its deadline, or exited first. */
export class MockReadinessError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MockReadinessError'
  }
}

/** The host every helper binds and every spec dials. */
export const MOCK_HOST = '127.0.0.1'

/** Idle-machine budget for one helper to announce itself and answer `/health`. */
const IDLE_READINESS_MS = 20_000

/**
 * The readiness budget stretched by the one-minute load per core, floored at 1x
 * and capped at 3x, as the quality gates' budgets are: a busy machine is slow,
 * not broken, but a wait still ends.
 */
export const readinessDeadlineMs = (
  idleMs: number = IDLE_READINESS_MS,
  load: number = loadavg()[0] ?? 0,
  cores: number = Math.max(1, cpus().length)
): number => Math.round(idleMs * Math.min(3, Math.max(1, load / cores)))

/** Options of {@link awaitMockReady}. */
export interface AwaitMockReadyOptions {
  /** The helper as a sentence names it: `the AI mock`. */
  readonly name: string
  /** Resolves with the announcement, or `undefined` when the child exited first. */
  readonly announced: Promise<MockAnnouncement | undefined>
  /** The port asked for, named in the failure before any announcement arrives. */
  readonly requestedPort: number
  /** Whether a `/health` body comes from OUR child (a stray answers too). */
  readonly isOurs: (body: unknown, announcement: MockAnnouncement) => boolean
  /** Kills the child; called once, on expiry. */
  readonly kill: () => void
  readonly deadlineMs?: number
  readonly probeTimeoutMs?: number
  readonly intervalMs?: number
}

/** The slice of a `node:net`/`node:http` server {@link listenOnLoopback} drives. */
interface Listenable {
  listen(port: number, host: string, callback: () => void): unknown
  once(event: 'error', listener: (err: Error) => void): unknown
  off(event: 'error', listener: (err: Error) => void): unknown
}

/**
 * Listen on `127.0.0.1:<port>` and resolve once bound, or REJECT on a bind
 * error. A bare `listen(port, cb)` binds the dual-stack wildcard and, on a
 * failure such as `EADDRINUSE`, emits `error` with nobody listening for it,
 * so the promise wrapped around it never settles.
 */
export function listenOnLoopback(server: Listenable, port: number, name: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      reject(
        new MockReadinessError(`${name} could not listen on ${MOCK_HOST}:${port}: ${err.message}`)
      )
    }
    server.once('error', onError)
    server.listen(port, MOCK_HOST, () => {
      server.off('error', onError)
      resolve()
    })
  })
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** One health probe, aborted after `timeoutMs`; `undefined` on any failure. */
async function probe(url: string, timeoutMs: number): Promise<unknown> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return undefined
    return (await res.json()) as unknown
  } catch {
    return undefined
  }
}

/**
 * Wait until the helper announces itself and answers `/health` on
 * `127.0.0.1:<port>` as itself, within one deadline. Throws
 * {@link MockReadinessError} after killing the child when it does not.
 */
export async function awaitMockReady(options: AwaitMockReadyOptions): Promise<MockAnnouncement> {
  const deadlineMs = options.deadlineMs ?? readinessDeadlineMs()
  const probeTimeoutMs = options.probeTimeoutMs ?? 1000
  const intervalMs = options.intervalMs ?? 100
  const expiresAt = Date.now() + deadlineMs
  const seconds = (deadlineMs / 1000).toFixed(1)
  const expire = (port: number): never => {
    options.kill()
    throw new MockReadinessError(
      `${options.name} did not answer on ${MOCK_HOST}:${port} within ${seconds} s`
    )
  }

  const timer = { id: undefined as ReturnType<typeof setTimeout> | undefined }
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer.id = setTimeout(() => resolve('timeout'), deadlineMs)
  })
  const announcement = await Promise.race([options.announced, timedOut])
  clearTimeout(timer.id)
  if (announcement === 'timeout') return expire(options.requestedPort)
  if (announcement === undefined) {
    throw new MockReadinessError(`${options.name} exited before announcing its port`)
  }

  const url = `http://${MOCK_HOST}:${announcement.port}/health`
  while (Date.now() < expiresAt) {
    const left = expiresAt - Date.now()
    const body = await probe(url, Math.max(1, Math.min(probeTimeoutMs, left)))
    if (body !== undefined && options.isOurs(body, announcement)) return announcement
    await sleep(Math.min(intervalMs, Math.max(0, expiresAt - Date.now())))
  }
  return expire(announcement.port)
}
