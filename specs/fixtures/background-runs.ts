/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Wait until the work a request started in the background has finished.
 *
 * A request can answer before the work it started is done: a record write
 * answers once its row is committed while its automations, webhooks and mail
 * run on. A spec asserting that something did NOT happen ("the stranger got no
 * mail", "no account exists") reads too early if that work is still running,
 * and passes whether or not it would have happened. Draining first turns the
 * absence into a real observation.
 *
 * The count comes from `GET /test/background-runs`, a developer-only route
 * answering `{ "inFlight": <number> }` on a loopback server outside
 * `NODE_ENV=production`, in spawn and in-process mode alike. Anywhere else it
 * answers the not-found page, and the wait fails at once saying so rather than
 * passing on nothing.
 */

import type { APIRequestContext } from '@playwright/test'

/** The developer-only route that reports the in-flight background runs. */
export const BACKGROUND_RUNS_PATH = '/test/background-runs'

/** How long a drain may take before the wait fails, in milliseconds. */
export const DEFAULT_DRAIN_TIMEOUT_MS = 10_000

/**
 * The in-flight count a `/test/background-runs` answer carries, or `undefined`
 * when the body is not `{ inFlight: <non-negative integer> }`.
 */
export function inFlightOf(body: unknown): number | undefined {
  if (typeof body !== 'object' || body === null || !('inFlight' in body)) return undefined
  const { inFlight } = body as { readonly inFlight: unknown }
  return typeof inFlight === 'number' && Number.isInteger(inFlight) && inFlight >= 0
    ? inFlight
    : undefined
}

/** The failure message of a wait that timed out, naming the last count it read. */
export function drainTimeoutMessage(lastSeen: number, timeoutMs: number): string {
  return `waitForBackgroundDrain: background runs did not drain to 0 within ${String(timeoutMs)} ms (last saw ${String(lastSeen)} in flight)`
}

/** The pauses between two reads, in milliseconds; the last one repeats. */
const POLL_INTERVALS_MS = [50, 100, 250, 500] as const

interface DrainClock {
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
}

const realClock: DrainClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

/**
 * Read the in-flight count until it is 0, throwing once `timeoutMs` has passed
 * with the count read last. A read that throws ends the wait with that error:
 * a closed route is not a count that might still drop.
 */
export async function pollUntilDrained(
  read: () => Promise<number>,
  timeoutMs: number,
  clock: DrainClock = realClock
): Promise<void> {
  const deadline = clock.now() + timeoutMs
  for (let attempt = 0; ; attempt += 1) {
    const lastSeen = await read()
    if (lastSeen === 0) return
    if (clock.now() >= deadline) throw new Error(drainTimeoutMessage(lastSeen, timeoutMs))
    const pause = POLL_INTERVALS_MS[Math.min(attempt, POLL_INTERVALS_MS.length - 1)] ?? 500
    await clock.sleep(Math.min(pause, Math.max(0, deadline - clock.now())))
  }
}

/** One read of `GET /test/background-runs`, throwing when the route is closed or malformed. */
async function readInFlight(request: APIRequestContext): Promise<number> {
  const response = await request.get(BACKGROUND_RUNS_PATH)
  if (response.status() !== 200) {
    throw new Error(
      `waitForBackgroundDrain: ${BACKGROUND_RUNS_PATH} answered ${String(response.status())}; the route is closed under NODE_ENV=production and on a public origin`
    )
  }
  const body: unknown = await response.json().catch(() => undefined)
  const count = inFlightOf(body)
  if (count === undefined) {
    throw new Error(
      `waitForBackgroundDrain: ${BACKGROUND_RUNS_PATH} answered ${JSON.stringify(body)}, not { inFlight: <number> }`
    )
  }
  return count
}

/**
 * Wait until no background run is in flight on the server `request` talks to.
 *
 * Throws at once when the route is closed (a non-200 answer: production
 * `NODE_ENV` or a public origin) or answers a body without a count, and after
 * `timeout` ms (default {@link DEFAULT_DRAIN_TIMEOUT_MS}) naming the count it
 * last saw.
 *
 * @example
 *   await request.post('/api/auth/email-otp/send-verification-otp', { data })
 *   await waitForBackgroundDrain(request)
 *   expect(mailTo(stranger)).toHaveLength(0)
 */
export async function waitForBackgroundDrain(
  request: APIRequestContext,
  options: { readonly timeout?: number } = {}
): Promise<void> {
  await pollUntilDrained(() => readInFlight(request), options.timeout ?? DEFAULT_DRAIN_TIMEOUT_MS)
}
