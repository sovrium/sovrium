/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fault axis: `intercept`, `clearIntercepts`, `offline`, `expireSession`,
 * and how a fault shot waits for — and proves — the state it declares.
 *
 * Faults are produced in the BROWSER, never by breaking the host: an
 * `intercept` is a `page.route` installed before the next navigation, so the
 * source answers the declared status, is aborted, or is held. Every request a
 * handler answers is recorded in an `InjectionLedger` (`capture-health.ts`), so
 * the shot's health classifies by origin: injected responses land in
 * `injected`, never in `rateLimited` / `serverErrors`, and a REAL 429 or 5xx
 * during a fault shot still makes it INVALID.
 *
 * - **Loading**: the handler HOLDS the response until the shot has landed
 *   (`delay` is only the cap); the shot skips the loading wait, waits for a
 *   `LOADING_MARKERS` match, and is INVALID when none is visible.
 * - **Error / network**: intercepts are unlimited unless `times` says otherwise
 *   (the page's query client retries twice), and the shot waits for an island's
 *   error branch (`fault-markers.ts`); the first marker seen is `markerSeen`.
 * - **Never triggered**: an intercept that matched nothing makes the shot
 *   INVALID — the likely defect is a wrong glob, and it must not pass for a
 *   photographed error.
 */

import { createInjectionLedger, faultShotProblem, LOADING_MARKERS } from '../capture-health'
import { endpointGlob } from './console-sources'
import { EMPTY_MARKERS, ERROR_MARKERS, LOADING_STATE_MARKERS, type Marker } from './fault-markers'
import { injectedErrorBody } from './fault-presets'
import { globToRegExp, type ShotJob } from './matrix'
import type { Step } from './scenario-schema'
import type { Observed } from './shot-taker'
import type { StepEnv } from './step-actions'
import type { FaultAxis, FaultController } from './step-runner'
import type { BrowserContext, Page, Route } from '@playwright/test'

const MARKER_WAIT_MS: Readonly<Record<string, number>> = {
  loading: 8000,
  error: 15_000,
  network: 15_000,
  empty: 5000,
  session: 0,
}

const MARKER_POLL_MS = 150

const firstVisible = async (
  page: Page,
  markers: readonly Marker[],
  timeoutMs: number
): Promise<string | undefined> => {
  const deadline = Date.now() + timeoutMs
  do {
    for (const marker of markers)
      if (
        await page
          .locator(marker.selector)
          .first()
          .isVisible()
          .catch(() => false)
      )
        return `${marker.island}: ${marker.selector}`
    await new Promise((done) => setTimeout(done, MARKER_POLL_MS))
  } while (Date.now() < deadline)
  return undefined
}

const markersFor = (faultKind: ShotJob['faultKind']): readonly Marker[] => {
  if (faultKind === 'loading')
    return [
      ...LOADING_STATE_MARKERS,
      ...LOADING_MARKERS.map((m) => ({ island: 'loading', selector: m.selector })),
    ]
  if (faultKind === 'empty') return [...EMPTY_MARKERS, ...ERROR_MARKERS]
  return ERROR_MARKERS
}

/** The fulfilled body of a status intercept: `"empty"` is no body; an error status defaults to a JSON error. */
export const interceptBody = (status: number, body: unknown): string =>
  body === 'empty' ? '' : JSON.stringify(body ?? (status >= 400 ? injectedErrorBody(status) : {}))

/**
 * How many requests a fault had taken by the time of the shot, and how many of
 * them are still unanswered. A request a handler took counts whether its
 * response landed, was aborted, is held, or is a delayed status still waiting —
 * so a `delay` intercept pending at shot time is TRIGGERED, not "never
 * triggered" (the palette's searching state). Pure.
 */
export const takenAtShot = (input: {
  readonly intercepted: number
  readonly responses: number
  readonly holding: number
  readonly releasedHolds: number
  readonly aborted: number
}): { readonly taken: number; readonly pending: number } => ({
  taken: Math.max(
    input.intercepted,
    input.responses + input.holding + input.releasedHolds + input.aborted
  ),
  pending: Math.max(0, input.intercepted - input.responses - input.aborted - input.releasedHolds),
})

/** The glob of an `intercept.match`: as written, or the endpoint's when it names a source. */
export const matchGlob = (match: Extract<Step, { readonly kind: 'intercept' }>['match']): string =>
  typeof match === 'string' ? match : endpointGlob(match.source)

/** How long a loading shot waits for its hold intercept's first request (a debounce is ~300 ms). */
const FIRST_HOLD_WAIT_MS = 3000

/** Resolve once `taken()` holds, or after `capMs`. */
export const untilTaken = async (taken: () => boolean, capMs: number): Promise<void> => {
  const deadline = performance.now() + capMs
  while (!taken() && performance.now() < deadline) await new Promise((done) => setTimeout(done, 50))
}

const attach = (page: Page, context: BrowserContext, env: StepEnv): FaultController => {
  const ledger = createInjectionLedger()
  const holding = new Set<object>()
  const releases: (() => Promise<void>)[] = []
  let interceptInstalled = false
  /** Holds released by their cap before the shot: triggered, but no longer held. */
  let releasedHolds = 0
  /** Requests this page's handlers aborted (`abort: true`). */
  let aborted = 0
  /**
   * Every request a handler took, answered or not: a `delay` intercept with a
   * status has taken the request and is still waiting at shot time, so its
   * response has not landed yet — it was triggered all the same.
   */
  let intercepted = 0
  /** Hold intercepts, matched by URL at REQUEST time: the settle sees a request before its route handler runs. */
  const holdPatterns: { readonly pattern: RegExp; readonly method?: string }[] = []

  const releaseHeld = async (): Promise<void> => {
    const pending = releases.splice(0)
    holding.clear()
    releasedHolds = 0
    aborted = 0
    intercepted = 0
    await Promise.all(pending.map((release) => release()))
  }

  const intercept = async (step: Extract<Step, { readonly kind: 'intercept' }>): Promise<void> => {
    interceptInstalled = true
    let remaining = step.times ?? Number.POSITIVE_INFINITY
    const pattern = globToRegExp(matchGlob(step.match))
    if (step.status === undefined && step.abort !== true)
      holdPatterns.push({
        pattern,
        ...(step.method === undefined ? {} : { method: step.method.toUpperCase() }),
      })
    await page.route(pattern, async (route: Route) => {
      const request = route.request()
      if (
        (step.method !== undefined && request.method() !== step.method.toUpperCase()) ||
        remaining <= 0
      ) {
        await route.fallback()
        return
      }
      remaining -= 1
      ledger.mark(request)
      intercepted += 1
      if (step.abort === true) {
        // An aborted request never produces a response event, so the shot's
        // traffic cannot see it: it is counted here, or a network fault would
        // read as "never triggered".
        aborted += 1
        await route.abort('failed').catch(() => undefined)
        return
      }
      if (step.status === undefined) {
        // A hold: released after the shot (or at the cap), then sent on as is.
        holding.add(request)
        let released = false
        const release = async (): Promise<void> => {
          if (released) return
          released = true
          if (holding.delete(request)) releasedHolds += 1
          await route.continue().catch(() => undefined)
        }
        releases.push(release)
        setTimeout(() => void release(), step.delay ?? 0)
        return
      }
      if (step.delay !== undefined) await new Promise((done) => setTimeout(done, step.delay))
      await route
        .fulfill({
          status: step.status,
          contentType: 'application/json',
          body: interceptBody(step.status, step.body),
        })
        .catch(() => undefined)
    })
  }

  const execute = async (step: Step): Promise<void> => {
    switch (step.kind) {
      case 'intercept':
        return intercept(step)
      case 'clearIntercepts':
        await releaseHeld()
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        holdPatterns.splice(0)
        interceptInstalled = false
        return
      case 'offline':
        return context.setOffline(step.on)
      case 'expireSession': {
        if (step.mode === 'cookies') return context.clearCookies()
        // Revoke on the server, keep the browser's cookie: what a session
        // ended elsewhere looks like from this page.
        const cookies = await context.cookies()
        await page.request.post(`${env.baseUrl}/api/auth/sign-out`, {
          headers: { origin: env.baseUrl, referer: `${env.baseUrl}/` },
          failOnStatusCode: false,
        })
        await context.addCookies(cookies)
        return
      }
      default:
        throw new Error(`step \`${step.kind}\` is not a fault step`)
    }
  }

  const prepareShot = async (job: ShotJob, observed: Observed) => {
    const kind = job.faultKind ?? 'error'
    // A hold installed before a DEBOUNCED request (the palette's search) has
    // taken nothing yet when the loading marker first shows: wait for its
    // first request, bounded, so the shot photographs the held state.
    if (holdPatterns.length > 0) await untilTaken(() => intercepted > 0, FIRST_HOLD_WAIT_MS)
    const markerSeen =
      (MARKER_WAIT_MS[kind] ?? 0) === 0
        ? undefined
        : await firstVisible(page, markersFor(kind), MARKER_WAIT_MS[kind] ?? 0)
    const injected = observed.responses.filter((r) => r.injected)
    const perPath = new Map<string, number>()
    for (const r of injected) {
      const path = URL.canParse(r.url) ? new URL(r.url).pathname : r.url
      perPath.set(path, (perPath.get(path) ?? 0) + 1)
    }
    const retries = Math.max(0, ...[...perPath.values()].map((n) => n - 1))
    const held = holding.size > 0
    const { taken, pending } = takenAtShot({
      intercepted,
      responses: injected.length,
      holding: holding.size,
      releasedHolds,
      aborted,
    })
    const problem = faultShotProblem({
      faultKind: kind,
      interceptInstalled,
      // A held request has no response yet: being held IS the trigger.
      injectedCount: taken,
      markerSeen,
      held,
    })
    const noMarker = kind === 'loading' && held && markerSeen === undefined
    return {
      ...(markerSeen === undefined ? (noMarker ? { markerSeen: null } : {}) : { markerSeen }),
      ...(noMarker ? { observed: 'no-loading-marker' } : {}),
      ...(problem === undefined ? {} : { problem }),
      ...(retries > 0 ? { retriesObserved: retries } : {}),
      ...(job.source === undefined ? {} : { source: job.source }),
      ...(aborted > 0 ? { aborted } : {}),
      // Taken but not yet answered (a hold, or a delayed status intercept).
      ...(pending > 0 ? { held: pending } : {}),
    }
  }

  return {
    isInjected: ledger.has,
    isHeld: (request) => {
      if (typeof request !== 'object' || request === null) return false
      if (holding.has(request)) return true
      const r = request as { url?: () => string; method?: () => string }
      const url = r.url?.() ?? ''
      return holdPatterns.some(
        (h) => h.pattern.test(url) && (h.method === undefined || r.method?.() === h.method)
      )
    },
    execute,
    prepareShot,
    afterShot: releaseHeld,
  }
}

/** The fault axis the runner hands every cell and setup. */
export const createFaultAxis = (): FaultAxis => ({ attach })
