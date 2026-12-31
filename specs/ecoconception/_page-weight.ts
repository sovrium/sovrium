/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared page-weight measurement for the two ecoconception byte budgets.
 *
 * Both `default-render-page-weight.spec.ts` (the DEFAULT render, two regimes)
 * and `low-data-mode.spec.ts` (`ADMIN-ECO-LOW-DATA-MODE-005`, the LOW-DATA
 * variant) budget page weight, and a budget is only comparable to another
 * budget when both are measured the same way. This module is that one way,
 * imported by both rather than restated in each — the same reasoning the
 * low-data spec applies to `HEAVY_ISLANDS`: two artifacts holding private
 * copies of one definition drift into agreeing about something neither of
 * them measures.
 *
 * WHAT IS MEASURED — STATE THE BASIS OR THE NUMBER IS UNINTERPRETABLE
 * ------------------------------------------------------------------
 * {@link weighPageLoad} sums the **decoded response-body bytes** of the HTML
 * document plus **every sub-resource whose response arrived up to and including
 * the `load` event**. Two choices, each deliberate:
 *
 * - **Decoded, not on-wire.** The server may send a body gzip-encoded, so the
 *   bytes on the wire depend on the encoding as much as on the payload. The
 *   decoded length is the one that stays comparable between two pages and two
 *   budgets: with on-wire bytes, a change of compression would move every
 *   ceiling without a single byte of payload changing.
 *
 * - **Up to `load`, not `networkidle`.** `load` is the phase the visitor waits
 *   on, and it is an event rather than a heuristic timeout — `networkidle` is
 *   timing-sensitive and would fold genuinely-deferred lazy chunks into a
 *   critical-path budget.
 *
 * - **Or up to the later of `load` and the islands' mount**, when the caller
 *   names islands in {@link WeighOptions.untilMounted}. A page with an island is
 *   not usable at `load`: the island's chunks may still be on the wire, and a
 *   visitor downloads them before the island works. Weighing only to `load`
 *   therefore measures WHEN bytes arrive as much as how many, so a change that
 *   merely moves the same bytes earlier (a `modulepreload`) reddens a ceiling
 *   with no growth, and chunks that arrive after `load` are never counted. The
 *   mount is an event too: each named island's host carries
 *   `data-island-mounted="true"` once its component has replaced the server
 *   markup. Responses that arrive after the last named island mounted are still
 *   left out, so a lazy chunk a later interaction fetches stays out of the budget.
 *
 * WHAT FAILS WHEN THERE IS NOTHING TO MEASURE
 * -------------------------------------------
 * `expect(totalBytes).toBeLessThan(CEILING)` is satisfied by zero. A listener
 * that never attaches, a `body()` that always throws, or a page that 404s all
 * produce a passing budget over an empty measurement. Every field beside
 * `totalBytes` exists so a caller can floor the measurement itself and fail in
 * exactly those cases instead of passing.
 */

import type { Page, Response } from '@playwright/test'

/** Marker identifying a built island chunk request by URL. */
export const ISLAND_CHUNK_MARKER = 'island-client-'

/** How far a weighing reaches. */
export interface WeighOptions {
  /**
   * The island types (their `data-island` values) the weighing waits for:
   * responses are counted up to the later of `load` and the moment every named
   * island's host reports `data-island-mounted="true"`. Omitted or empty, the
   * weighing stops at `load`.
   */
  readonly untilMounted?: readonly string[]
}

export interface PageLoadWeight {
  /** Decoded body bytes of every response that arrived up to the end of the weighing. */
  readonly totalBytes: number
  /** How many responses were counted — 0 means the measurement collapsed. */
  readonly responseCount: number
  /** Decoded bytes of the HTML document itself. */
  readonly documentBytes: number
  /** How many `text/css` responses were counted. */
  readonly stylesheetCount: number
  /** Decoded bytes of every `text/css` response — the compiled stylesheet alone. */
  readonly stylesheetBytes: number
  /** How many built island chunks the browser requested. */
  readonly islandChunkCount: number
}

/**
 * Navigate to `path` and weigh everything the browser fetched to get there.
 *
 * The `response` listener records the URL and content-type SYNCHRONOUSLY at
 * event time and captures the `Response`; every body is read only after the
 * awaited navigation, so a response that fires before `load` is counted even
 * if its body resolves afterwards. Reading bodies inside the handler instead
 * would race the page (`sovrium/no-response-body-in-listener`) and silently
 * under-count.
 */
export async function weighPageLoad(
  page: Page,
  path: string,
  options: WeighOptions = {}
): Promise<PageLoadWeight> {
  const captured: { url: string; contentType: string; response: Response }[] = []

  const onResponse = (response: Response) => {
    captured.push({
      url: response.url(),
      contentType: response.headers()['content-type'] ?? '',
      response,
    })
  }

  page.on('response', onResponse)
  await page.goto(path, { waitUntil: 'load' })
  for (const island of options.untilMounted ?? []) {
    await page
      .locator(`[data-island="${island}"][data-island-mounted="true"]`)
      .first()
      .waitFor({ state: 'attached' })
  }
  page.off('response', onResponse)
  const measured = await Promise.all(
    captured.map(async ({ url, contentType, response }) => ({
      url,
      contentType,
      // A body that cannot be read contributes 0 rather than aborting the
      // whole measurement; the callers' controls catch a wholesale collapse.
      bytes: await response
        .body()
        .then((buffer) => buffer.length)
        .catch(() => 0),
    }))
  )

  return {
    totalBytes: measured.reduce((sum, entry) => sum + entry.bytes, 0),
    responseCount: measured.length,
    documentBytes: measured
      .filter((entry) => entry.contentType.includes('text/html'))
      .reduce((sum, entry) => sum + entry.bytes, 0),
    stylesheetCount: measured.filter((entry) => entry.contentType.includes('text/css')).length,
    stylesheetBytes: measured
      .filter((entry) => entry.contentType.includes('text/css'))
      .reduce((sum, entry) => sum + entry.bytes, 0),
    islandChunkCount: measured.filter((entry) => entry.url.includes(ISLAND_CHUNK_MARKER)).length,
  }
}
