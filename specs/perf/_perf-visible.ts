/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * When a page the reader returns to became visible, and which requests were
 * answered before it: `answered-before-visible`, read on the BROWSER's clock.
 *
 * Comparing each request's end, stamped in Node when Playwright reports it, with the
 * moment Playwright's `toBeVisible()` poll notices the heading would compare two clocks
 * a poll apart: a page shown at once from memory, whose re-read behind it is answered
 * in a few milliseconds, would count that re-read as waited for in some runs and not in
 * others.
 *
 * So both instants are read in the page: a mutation observer stamps `performance.now()`
 * when the destination's level-one heading is in the document and laid out, and the
 * Resource Timing entries give each request's `responseEnd` on the same clock. A page
 * shown from what the browser holds is the one the engine marks
 * `data-revisit="pending"` after the swap (`islands/navigation/spa-nav-revisit.ts`);
 * its re-read of the page itself is behind it by construction and never counts,
 * whatever its timing.
 */

import type { Page } from '@playwright/test'

/** One request the page made after the probe was armed, on the page's clock. */
export interface ObservedRequest {
  readonly path: string
  readonly startTime: number
  readonly responseEnd: number
}

/** What the page saw between the probe being armed and being read. */
export interface VisibleObservation {
  /** When the destination's heading was in the document and laid out. */
  readonly visibleAt: number
  /** Whether the engine showed the page from memory (`data-revisit="pending"` was set). */
  readonly fromMemory: boolean
  /** The path on screen once visible: the page a remembered page's re-read reads again. */
  readonly destination: string
  readonly requests: readonly ObservedRequest[]
}

/** A path with an extension is a static file, never counted. */
const STATIC_FILE = /\.[a-z0-9]+$/i

/**
 * The requests answered before the page became visible: what the reader
 * waited for. Static files are not counted, and neither is the re-read of a
 * page shown from memory.
 */
export const answeredBeforeVisible = (observation: VisibleObservation): number =>
  observation.requests.filter(
    (request) =>
      !STATIC_FILE.test(request.path) &&
      request.responseEnd <= observation.visibleAt &&
      !(observation.fromMemory && request.path === observation.destination)
  ).length

/** The probe's state, kept on `window` between arming and reading. */
interface ProbeState {
  armedAt: number
  visibleAt: number | undefined
  fromMemory: boolean
  observer: MutationObserver
}

const PROBE_KEY = '__sovriumPerfVisibleProbe'

/**
 * Arm the probe before the click or the Back that returns to `title`. It
 * forgets the resource entries so far, so only this move's requests are read.
 */
export const armVisibleProbe = (page: Page, title: string): Promise<void> =>
  page.evaluate(
    ({ key, wanted }) => {
      const host = window as unknown as Record<string, ProbeState | undefined>
      host[key]?.observer.disconnect()
      performance.clearResourceTimings()
      performance.setResourceTimingBufferSize(2000)
      const shows = (): boolean =>
        Array.from(document.querySelectorAll('h1')).some(
          (h1) =>
            (h1.textContent ?? '').toLowerCase().includes(wanted.toLowerCase()) &&
            h1.getClientRects().length > 0
        )
      const state: ProbeState = {
        armedAt: performance.now(),
        visibleAt: undefined,
        fromMemory: false,
        observer: new MutationObserver((records) => {
          const now = performance.now()
          if (
            records.some(
              (record) =>
                record.type === 'attributes' &&
                record.target instanceof Element &&
                record.target.getAttribute('data-revisit') === 'pending'
            )
          ) {
            state.fromMemory = true
          }
          if (state.visibleAt === undefined && shows()) state.visibleAt = now
        }),
      }
      state.observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['data-revisit', 'class', 'style', 'hidden'],
      })
      host[key] = state
    },
    { key: PROBE_KEY, wanted: title }
  )

/**
 * Read what the armed probe saw, once the page has settled. Throws when the
 * probe is gone (a document load replaced the page) or never saw the heading:
 * a broken instrument, never a count of 0.
 */
export const readVisibleProbe = async (page: Page): Promise<VisibleObservation> => {
  const read = await page.evaluate((key) => {
    const host = window as unknown as Record<string, ProbeState | undefined>
    const state = host[key]
    if (state === undefined) return undefined
    state.observer.disconnect()
    host[key] = undefined
    const requests = performance
      .getEntriesByType('resource')
      .filter((entry) => entry.startTime >= state.armedAt)
      .map((entry) => {
        const url = new URL(entry.name, window.location.href)
        return {
          path: url.origin === window.location.origin ? url.pathname : url.href,
          startTime: entry.startTime,
          responseEnd: (entry as PerformanceResourceTiming).responseEnd,
        }
      })
    return {
      visibleAt: state.visibleAt,
      fromMemory: state.fromMemory,
      destination: window.location.pathname,
      requests,
    }
  }, PROBE_KEY)
  if (read === undefined) {
    throw new Error(
      'answered-before-visible: the probe is gone, so a document load replaced the page'
    )
  }
  if (read.visibleAt === undefined) {
    throw new Error('answered-before-visible: the probe never saw the destination heading')
  }
  return { ...read, visibleAt: read.visibleAt }
}
