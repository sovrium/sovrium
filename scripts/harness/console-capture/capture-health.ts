/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a capture is a picture of the page, or of the page failing to load.
 *
 * ## The defect this exists for
 *
 * The app rate-limits `GET /api/tables/*` reads to 100 requests per 60 s per
 * IP. A template parity run makes four passes over the same preview — floor,
 * target, live, structure — and the grids and galleries of the later passes
 * are answered `429`. The islands then sit in their loading skeleton, the
 * screenshot is taken anyway, and the skeleton is SCORED: the assets gallery
 * once gained +1.31 pp on a picture of pulse bars. Nothing in the score said
 * so, because a skeleton is drawn in the same chrome the loaded card uses.
 *
 * So every capture now carries two observations, recorded in `capture.json`:
 *
 * 1. **Every response status**, counted per capture from the first navigation
 *    to the shot. Any `429` makes the capture INVALID — a rate-limited page is
 *    never the page, whatever it looks like.
 * 2. **Whether the frame still shows a loading state** after the settle, on the
 *    LIVE side of a template frame only. {@link LOADING_MARKERS} names what the
 *    islands render while they wait; the capture waits for them to clear, up to
 *    {@link LOADING_TIMEOUT_MS}, and a marker still visible then is INVALID too.
 *    Not on the console: its skeleton and spinner pages DRAW loading states on
 *    purpose, and not on a board, which is a drawing.
 *
 * An invalid capture is still written — the PNG is the evidence — but its
 * manifest carries `invalid`, the capture run exits non-zero, a re-run
 * recaptures it without `--force`, and `compare-captures.ts` scores the pair
 * `invalid-capture` and fails it under every gate setting.
 *
 * The cure is on the preview, not here: boot it with
 * `RATE_LIMIT_WINDOW_SECONDS=1` (see README.md, template runbook).
 *
 * @see scripts/harness/console-capture/README.md
 */

import type { Page } from '@playwright/test'

/** The status a rate-limited request answers. */
export const RATE_LIMITED_STATUS = 429

/** How long a live frame may still show a loading marker after the settle. */
export const LOADING_TIMEOUT_MS = 10_000

const LOADING_POLL_MS = 100

/**
 * What an island renders while its data is on the wire, and where it is written.
 *
 * `probe` is the literal the `writtenBy` files must still contain —
 * `capture-health.test.ts` holds every row against the source, so a renamed
 * marker fails a unit test instead of turning this guard blind.
 *
 * - `[data-skeleton-row]` — the data grid's skeleton body rows.
 * - `[role="status"][data-loading-status]` — the SSR placeholder of every
 *   data island (table, gallery, calendar, timeline, KPI, map) and the
 *   hydrated data views' own loading states (the shared view-states part).
 *   Keyed on the language-free `data-loading-status` attribute, never on the
 *   `aria-label`: that label is localised (`Chargement de l’indicateur…` on a
 *   French page), so a prefix match on English text would go blind on every
 *   non-English frame.
 * - `[aria-busy="true"]` — a lazily loaded island or editor still arriving.
 *
 * The designed `skeleton` COMPONENT (`data-skeleton=""`) is deliberately NOT a
 * marker: it is a component an app draws on purpose, and a template board may
 * draw it too.
 */
export const LOADING_MARKERS: readonly {
  readonly selector: string
  readonly probe: string
  readonly writtenBy: readonly string[]
}[] = [
  {
    selector: '[data-skeleton-row]',
    probe: 'data-skeleton-row=',
    writtenBy: ['src/presentation/islands/data-table/skeleton-rows.tsx'],
  },
  {
    selector: '[role="status"][data-loading-status]',
    probe: 'data-loading-status=""',
    writtenBy: [
      'src/presentation/render/registry/data-table-skeleton.tsx',
      'src/presentation/render/registry/island-data-components.tsx',
      'src/presentation/islands/parts/view-states.tsx',
    ],
  },
  {
    selector: '[aria-busy="true"]',
    probe: 'aria-busy="true"',
    writtenBy: ['src/presentation/render/registry/island-kit-skeleton.tsx'],
  },
]

/** One observed response. */
export interface ObservedResponse {
  readonly status: number
  readonly url: string
}

/** What `capture.json` records about the traffic behind one shot. */
export interface RequestHealth {
  /** Responses observed from the first navigation to the shot. */
  readonly requests: number
  /** How many of them answered {@link RATE_LIMITED_STATUS}. */
  readonly rateLimited: number
  /** The distinct paths that did, in first-seen order. */
  readonly rateLimitedPaths: readonly string[]
}

/** A capture's full health: its traffic, and the loading markers still visible. */
export interface CaptureHealth extends RequestHealth {
  /** Per marker selector, the elements still visible in the frame. Empty = cleared. */
  readonly loading: Readonly<Record<string, number>>
}

const pathOf = (url: string): string => (URL.canParse(url) ? new URL(url).pathname : url)

/** Count a list of responses into the manifest's shape. */
export const tallyResponses = (responses: readonly ObservedResponse[]): RequestHealth => {
  const limited = responses.filter((r) => r.status === RATE_LIMITED_STATUS)
  return {
    requests: responses.length,
    rateLimited: limited.length,
    rateLimitedPaths: [...new Set(limited.map((r) => pathOf(r.url)))],
  }
}

/**
 * Record every response a page receives, for the page's whole life.
 *
 * Attached right after `newPage`, before the first `goto`, and never disposed
 * between the navigation and the overlay click: a `429` answered to the grid a
 * drawer re-fetches is as invalidating as one answered on load.
 */
export const recordResponses = (
  page: Page
): { readonly health: () => RequestHealth; readonly dispose: () => void } => {
  const seen: ObservedResponse[] = []
  const on = (response: { status: () => number; url: () => string }): void => {
    seen.push({ status: response.status(), url: response.url() })
  }
  page.on('response', on)
  return { health: () => tallyResponses(seen), dispose: () => page.off('response', on) }
}

/**
 * Wait until no {@link LOADING_MARKERS} element is visible in the viewport, and
 * return what is still visible when the wait ends. Empty = cleared.
 *
 * Visible means a non-zero box that intersects the viewport and is not
 * `visibility: hidden` — the frame is a `fullPage: false` viewport shot, so a
 * skeleton below the fold is not in the picture and does not count.
 */
export const waitForLoadingCleared = async (
  page: Page,
  timeoutMs: number = LOADING_TIMEOUT_MS
): Promise<Readonly<Record<string, number>>> => {
  const selectors = LOADING_MARKERS.map((m) => m.selector)
  const count = (): Promise<Record<string, number>> =>
    page.evaluate((list) => {
      const out: Record<string, number> = {}
      for (const selector of list) {
        const visible = [...document.querySelectorAll(selector)].filter((el) => {
          const rect = el.getBoundingClientRect()
          return (
            rect.width > 0 &&
            rect.height > 0 &&
            rect.bottom > 0 &&
            rect.top < window.innerHeight &&
            getComputedStyle(el).visibility !== 'hidden'
          )
        }).length
        if (visible > 0) out[selector] = visible
      }
      return out
    }, selectors)
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const remaining = await count()
    if (Object.keys(remaining).length === 0 || Date.now() >= deadline) return remaining
    await new Promise((done) => setTimeout(done, LOADING_POLL_MS))
  }
}

/**
 * Why a capture is invalid, or `undefined` when it is a picture of the page.
 *
 * One sentence per cause, joined, so the printed line and the `invalid` field
 * in `capture.json` say the same thing.
 */
export const invalidReasonOf = (health: CaptureHealth): string | undefined => {
  const reasons: string[] = []
  if (health.rateLimited > 0) {
    const paths = health.rateLimitedPaths
    reasons.push(
      `${String(health.rateLimited)} of ${String(health.requests)} request(s) answered 429 ` +
        `(${paths.slice(0, 3).join(', ')}${paths.length > 3 ? ', …' : ''}) — boot the preview ` +
        'with RATE_LIMIT_WINDOW_SECONDS=1'
    )
  }
  const loading = Object.entries(health.loading).filter(([, n]) => n > 0)
  if (loading.length > 0)
    reasons.push(
      `still loading after ${String(LOADING_TIMEOUT_MS)}ms: ` +
        loading.map(([selector, n]) => `${selector} x${String(n)}`).join(', ')
    )
  return reasons.length === 0 ? undefined : reasons.join('; ')
}

/** The line a capture run prints for an invalid capture. */
export const formatInvalidLine = (label: string, reason: string): string =>
  `⚠ ${label} INVALID — ${reason}`

/** The manifest fields a capture's health adds. `invalid` only when it is. */
export const healthManifestFields = (
  health: CaptureHealth
): {
  readonly requests: RequestHealth
  readonly loading?: Readonly<Record<string, number>>
  readonly invalid?: string
} => {
  const invalid = invalidReasonOf(health)
  return {
    requests: {
      requests: health.requests,
      rateLimited: health.rateLimited,
      rateLimitedPaths: health.rateLimitedPaths,
    },
    ...(Object.keys(health.loading).length === 0 ? {} : { loading: health.loading }),
    ...(invalid === undefined ? {} : { invalid }),
  }
}

const invalidOf = (side: string, m: { readonly invalid?: unknown } | undefined): string[] =>
  typeof m?.invalid === 'string' && m.invalid !== '' ? [`${side}: ${m.invalid}`] : []

/**
 * The reason a PAIR is invalid: either side's manifest `invalid`, named by side.
 * Read by `compare-captures.ts`; a manifest written before the field existed
 * carries none and is judged as it always was.
 */
export const pairInvalidReason = (
  current: { readonly invalid?: unknown } | undefined,
  target: { readonly invalid?: unknown } | undefined
): string | undefined => {
  const reasons = [...invalidOf('current', current), ...invalidOf('target', target)]
  return reasons.length === 0 ? undefined : reasons.join(' | ')
}

/**
 * Whether a live route answered the status its pair expects.
 *
 * `expected` undefined is the default contract — any 2xx — which is what every
 * console route and every ordinary pair has always been held to. A pair that
 * declares `expectStatus` (a designed not-found page at its natural address)
 * must answer EXACTLY that status: a 404 pair that answers 200 is just as wrong
 * as a 200 pair that answers 404.
 */
export const statusProblem = (status: number, expected: number | undefined): string | undefined =>
  expected === undefined
    ? status >= 200 && status < 300
      ? undefined
      : `answered ${String(status)}`
    : status === expected
      ? undefined
      : `answered ${String(status)}, the pair expects ${String(expected)}`

/** A run's traffic so far: responses and 429s summed over every capture. */
export interface RunTraffic {
  readonly requests: number
  readonly rateLimited: number
}

/** Add one capture's traffic to the run's. `undefined` on both = the empty total. */
export const addTraffic = (
  total: RunTraffic | undefined,
  capture: Pick<RequestHealth, 'requests' | 'rateLimited'> | undefined
): RunTraffic => ({
  requests: (total?.requests ?? 0) + (capture?.requests ?? 0),
  rateLimited: (total?.rateLimited ?? 0) + (capture?.rateLimited ?? 0),
})

/**
 * The run's traffic line — the figure a run README's "requests / 429s" line
 * copies. Printed on every run, `0` included: a clean run is evidence too.
 */
export const formatTrafficLine = (traffic: RunTraffic): string =>
  `requests ${String(traffic.requests)} / 429s ${String(traffic.rateLimited)}`

// ---------------------------------------------------------------------------
// Origin classification (behaviour capture, fault axis)
// ---------------------------------------------------------------------------

/**
 * The requests a page's OWN route handlers answered (fulfilled, aborted or held)
 * — kept in a `WeakSet` keyed by the request object, so classification is by
 * ORIGIN, never by status. An injected 500 is the fault the shot declared; a
 * real 500 during the same shot is still a defect, and still INVALID.
 */
export interface InjectionLedger {
  readonly mark: (request: object) => void
  readonly has: (request: unknown) => boolean
}

export const createInjectionLedger = (): InjectionLedger => {
  const injected = new WeakSet<object>()
  return {
    mark: (request) => {
      injected.add(request)
    },
    has: (request) => typeof request === 'object' && request !== null && injected.has(request),
  }
}

/** One response, with its origin. */
export interface ClassifiedResponse extends ObservedResponse {
  readonly injected: boolean
}

/** What the run's handlers produced: how many, by status, on which paths. */
export interface InjectedHealth {
  readonly count: number
  readonly byStatus: Readonly<Record<string, number>>
  readonly paths: readonly string[]
}

/** Tally the injected responses apart from the real traffic. */
export const tallyInjected = (responses: readonly ClassifiedResponse[]): InjectedHealth => {
  const injected = responses.filter((r) => r.injected)
  const byStatus: Record<string, number> = {}
  for (const r of injected) byStatus[String(r.status)] = (byStatus[String(r.status)] ?? 0) + 1
  return {
    count: injected.length,
    byStatus,
    paths: [...new Set(injected.map((r) => pathOf(r.url)))],
  }
}

/**
 * Why a fault shot is not a picture of its declared state, or `undefined`.
 *
 * - an intercept was installed and nothing matched it: "declared but never
 *   triggered" — the likely authoring defect, a wrong glob;
 * - a loading shot whose hold was RELEASED before the shot: it photographed
 *   whatever came after the loading state.
 *
 * A loading shot taken while the response is still held is in its loading
 * state by construction: no visible marker is then an OBSERVATION (the page
 * draws no recognisable skeleton), recorded and tallied, not a defect of the
 * capture. Likewise an error shot whose island drew no known marker: the marker
 * table is fragile, so the shot is kept and judged by the review.
 */
export const faultShotProblem = (input: {
  readonly faultKind: 'loading' | 'error' | 'empty' | 'network' | 'session'
  readonly interceptInstalled: boolean
  readonly injectedCount: number
  readonly markerSeen: string | undefined
  /** Whether a response was still held when the shot was taken. */
  readonly held: boolean
}): string | undefined => {
  if (input.interceptInstalled && input.injectedCount === 0)
    return 'fault declared but never triggered — no request matched the intercept'
  if (input.faultKind === 'loading' && input.interceptInstalled && !input.held)
    return 'loading hold released before the shot — the shot photographed what came after'
  return undefined
}
