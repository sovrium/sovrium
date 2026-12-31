/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A panel's address, what asking for it can come back with, and what that
 * answer does to the page (`tabs-lazy-panels.ts` asks, and holds the loads).
 */

/**
 * The current URL with one query parameter set to a panel id, as a
 * SAME-ORIGIN PATH.
 *
 * A path rather than an absolute URL because one of the three uses is a
 * navigation sink: `toSafeRedirectPath` is the single canonical check
 * (`sovrium/no-unguarded-navigation`) and it is written for paths. The other
 * two — `fetch` and `pushState` — are equally happy with one, and the page's
 * other query parameters survive because this EDITS the live URL rather than
 * replacing its query wholesale.
 */
export function panelAddress(param: string, id: string): string {
  const url = new URL(window.location.href)
  url.searchParams.set(param, id)
  return `${url.pathname}${url.search}`
}

/** What asking for a panel came back with. */
export type PanelAnswer =
  | { readonly kind: 'panel'; readonly html: string }
  /** Answered busy (`503`, or `429`), with the seconds `Retry-After` named. */
  | { readonly kind: 'busy'; readonly seconds: number }
  /** Any other answer, an answer without the panel, or a network failure. */
  | { readonly kind: 'failed' }
  /** The reader left before the answer: the request was aborted. */
  | { readonly kind: 'given-up' }

/**
 * What a panel's answer does to the page: its markup is drawn (kept even for a
 * tab the reader has left, so a return to it costs nothing); for the tab she
 * is still on, a busy answer pauses it and any other failure sends her to its
 * address; for a load she left, or one given up, nothing at all.
 */
export const panelStep = (
  answer: PanelAnswer,
  current: boolean
): 'draw' | 'pause' | 'load' | 'drop' => {
  if (answer.kind === 'panel') return 'draw'
  if (answer.kind === 'given-up' || !current) return 'drop'
  return answer.kind === 'busy' ? 'pause' : 'load'
}

/**
 * The wait before a busy panel is asked for again: the seconds `Retry-After`
 * named plus up to a quarter, so the readers it refused do not all come back
 * at once.
 */
export const panelWaitMs = (seconds: number, random: number = Math.random()): number =>
  seconds * 1000 * (1 + random / 4)
