/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * When is a `sovrium start` the harness spawned actually READY — and on which port?
 *
 * The first `http://host:port` in the child's output and the first HTTP response of any
 * status answer neither question. Three things defeat them:
 *
 * 1. **The degraded holding listener.** A boot whose database is unreachable
 *    (`SQLITE_BUSY` past the busy timeout under load counts, as does a refused
 *    PostgreSQL) binds its port anyway, prints `[server] listening on
 *    http://127.0.0.1:3000 (degraded: database unreachable)` and answers 503 on EVERY
 *    route until the database comes back
 *    (`src/infrastructure/server/degraded-listener.ts`). A fixture taking the first URL
 *    and the first response would hand the test that 503 page, and the test would fail
 *    far downstream as "element not found".
 * 2. **A port that changes hands.** When the database comes back the holding
 *    listener lets go of its port and the real server binds again. If the port is
 *    the shared default (3000, when the spec sets no `PORT`) a parallel worker can
 *    take it in that gap; the real server then falls back to an OS-assigned port
 *    and announces it on a SECOND `listening on` line. The first URL now belongs to
 *    another worker's server, serving another app.
 * 3. **The same port on the other loopback address.** `localhost` is two addresses, and
 *    another program can hold the announced port on the one the server did not take. Any
 *    answer from it, a 404 included, would pass for the app's. The suite dials first the
 *    address the server binds, and the one shape that leaves open is refused here
 *    (`./localhost-address`).
 *
 * So readiness here is: the LAST `listening on` line that is not the degraded one
 * (the line the real boot prints after everything else), confirmed by
 * `GET /api/health` answering something other than 503 — the holding listener
 * answers 503 on every route, the real server's liveness probe never does. A
 * server still holding at the deadline fails LOUDLY, naming the holding mode and
 * carrying its output, instead of resolving into a page that is not the app.
 *
 * The parsing is pure and unit-tested in the sibling `.test.ts`; the wait takes
 * the child and an output reader so it can be tested against a real listener
 * without spawning the CLI.
 */

import { refuseSharedLocalhostPort } from './localhost-address'
import type { ChildProcess } from 'node:child_process'

/** The suffix the holding listener appends to its `listening on` line. */
const DEGRADED_MARKER = '(degraded'

/**
 * A `listening on` record: `[server] listening on http://127.0.0.1:3000`, with the
 * journal prefix (clock, ISO date, level) the log format may put in front of it.
 * The host may be a bracketed IPv6 literal.
 */
const LISTENING_LINE = /listening on https?:\/\/(\[[^\]\s]+\]|[^\s/:]+):(\d+)(.*)$/

/**
 * The startup banner's URL line, `  → http://localhost:3000`, alone on its line.
 * Only consulted when no `listening on` line is present at all (a log level that
 * filters `info` drops that record but not the banner). `→ Admin console: http://…`
 * does not match, by design: the banner's own first URL is the bound origin.
 */
const BANNER_LINE = /^\s*→\s+https?:\/\/(?:\[[^\]\s]+\]|[^\s/:]+):(\d+)\/?\s*$/

/** What the output says about the server's listener, so far. */
export interface ListenerState {
  /** The port the REAL server announced last, or `null` when it has not yet. */
  readonly servingPort: number | null
  /** The bind host in that same announcement; `null` when only the banner was printed. */
  readonly servingHost: string | null
  /** True when the holding listener announced itself and no real one has since. */
  readonly holding: boolean
}

/**
 * Read the child's accumulated output for the port the real server is serving on.
 *
 * Pure. The LAST non-degraded `listening on` line wins, because a server that held
 * and then recovered may announce a different port the second time. A degraded
 * line seen after the last real one means the server is holding again.
 */
export const readListenerState = (output: string): ListenerState => {
  const lines = output.split(/\r?\n/)
  const announcements = lines.flatMap((line) => {
    const match = LISTENING_LINE.exec(line)
    if (match?.[1] === undefined) return []
    const degraded = (match[3] ?? '').includes(DEGRADED_MARKER)
    return [{ host: match[1], port: Number(match[2]), degraded }]
  })

  if (announcements.length === 0) {
    const banner = lines.map((line) => BANNER_LINE.exec(line)?.[1]).find((port) => port)
    const servingPort = banner === undefined ? null : Number(banner)
    return { servingPort, servingHost: null, holding: false }
  }

  const last = announcements.at(-1)
  if (last?.degraded === true) return { servingPort: null, servingHost: null, holding: true }
  return { servingPort: last?.port ?? null, servingHost: last?.host ?? null, holding: false }
}

/** The ONE status the holding listener answers with, on every route. */
const HOLDING_STATUS = 503

/** One probe's answer, or why there was none. */
type ProbeOutcome =
  { readonly kind: 'ready' } | { readonly kind: 'not-ready'; readonly detail: string }

/**
 * Ask `GET /api/health` once. Ready on any status but 503: the real server's
 * liveness probe answers 200, and a redirect or an error page still proves the
 * app (not the holding listener) is answering, because the origin was checked to
 * reach no other program ({@link refuseSharedLocalhostPort}). Redirects are not followed, so a
 * host-redirecting app cannot send the probe to another origin.
 */
const probeHealth = async (
  origin: string,
  perAttemptMs: number,
  fetchHealth: HealthFetch
): Promise<ProbeOutcome> => {
  try {
    const response = await fetchHealth(`${origin}/api/health`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(perAttemptMs),
    })
    // Drain the body so the connection is released rather than left pending.
    await response.arrayBuffer().catch(() => undefined)
    return response.status === HOLDING_STATUS
      ? { kind: 'not-ready', detail: `GET /api/health answered ${HOLDING_STATUS}` }
      : { kind: 'ready' }
  } catch (error) {
    return {
      kind: 'not-ready',
      detail: `GET /api/health failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

/** The one HTTP call the readiness wait makes. `globalThis.fetch` in every real use. */
export type HealthFetch = (url: string, init: RequestInit) => Promise<Response>

/** Options for {@link awaitCliServerReady}. */
export interface AwaitCliServerReadyOptions {
  /** The spawned `sovrium start`. */
  readonly child: ChildProcess
  /** Everything the child has printed so far, stdout and stderr together. */
  readonly output: () => string
  /** The host the client addresses (`clientHostForServerEnv`, or `localhost`). */
  readonly host: string
  /** Overall budget, from the call to the first ready probe. */
  readonly timeoutMs: number
  /** How often the output is re-read and the probe retried. Default 100 ms. */
  readonly pollMs?: number
  /** Ceiling on one probe. Default 2000 ms. */
  readonly probeTimeoutMs?: number
  /**
   * The health request. Default `globalThis.fetch`. A seam for the unit test only:
   * a status assertion over a real socket races its own wall-clock budget on a
   * loaded machine (the probe times out before the 503 arrives), so the test that
   * pins "a 503 is never ready" answers in-process instead.
   */
  readonly fetch?: HealthFetch
}

/** The child has exited (or been killed): its exit is final and nothing will answer. */
const hasExited = (child: ChildProcess): boolean =>
  child.exitCode !== null || child.signalCode !== null

/**
 * Wait until the spawned server is genuinely ready, and return the port it serves on.
 *
 * Rejects — never resolves into a wrong page — when the child exits first, when it
 * is still in its degraded holding mode at the deadline, or when it never
 * announced a port or never answered. Every such rejection carries the child's output.
 * Rejects at once, naming the port, when another program answers `localhost` on it.
 * The caller owns the child and must kill it on rejection.
 */
export const awaitCliServerReady = async (options: AwaitCliServerReadyOptions): Promise<number> => {
  const pollMs = options.pollMs ?? 100
  const probeTimeoutMs = options.probeTimeoutMs ?? 2000
  const fetchHealth = options.fetch ?? ((url, init) => fetch(url, init))
  const deadline = Date.now() + options.timeoutMs
  const startedAt = Date.now()
  let sawHolding = false
  let lastDetail = 'no listening URL announced yet'

  while (Date.now() < deadline) {
    if (hasExited(options.child)) {
      throw new Error(
        `sovrium start exited (code ${String(options.child.exitCode)}, signal ${String(options.child.signalCode)}) before it was ready. Output:\n${options.output()}`
      )
    }
    const state = readListenerState(options.output())
    sawHolding ||= state.holding
    if (state.holding) {
      lastDetail = 'holding listener answering 503 (degraded: database unreachable)'
    } else if (state.servingPort !== null) {
      await refuseSharedLocalhostPort({
        clientHost: options.host,
        bindHost: state.servingHost ?? undefined,
        port: state.servingPort,
      })
      const outcome = await probeHealth(
        `http://${options.host}:${String(state.servingPort)}`,
        Math.min(probeTimeoutMs, Math.max(1, deadline - Date.now())),
        fetchHealth
      )
      // Re-check the exit after the probe: a child dying mid-probe must not be
      // reported as ready because something else answered on its old port.
      if (outcome.kind === 'ready' && !hasExited(options.child)) {
        if (sawHolding) {
          console.warn(
            `[e2e-fixture] pid ${String(options.child.pid)} booted into its degraded holding mode (database unreachable) and recovered after ${String(Date.now() - startedAt)}ms`
          )
        }
        return state.servingPort
      }
      if (outcome.kind === 'not-ready')
        lastDetail = `port ${String(state.servingPort)}: ${outcome.detail}`
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }

  const headline = sawHolding
    ? `sovrium start booted into its degraded holding mode (database unreachable; every route answers 503) and was still not serving the app after ${String(options.timeoutMs)}ms`
    : `sovrium start was not ready within ${String(options.timeoutMs)}ms`
  throw new Error(`${headline} — last: ${lastDetail}. Output:\n${options.output()}`)
}
