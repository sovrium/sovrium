/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which page a refresh in place reads, and whether what it read may still be
 * drawn. A navigation takes the reader to another address: from the moment it
 * takes over until it arrives (or gives up), no refresh starts, since the
 * address on screen is about to change and the page moved to is read by the
 * move itself; and a page read before it, or for an address the reader has
 * since left, is never drawn under the one arrived at.
 */

/** How many navigations have started: a page read before one of them is not drawn. */
let moves = 0

/** Whether a navigation is under way: taken over, not yet arrived nor given up. */
let moving = false

/** A navigation took over (`spa-nav-engine.ts`). */
export function noteMove(): void {
  moves += 1
  moving = true
}

/** The navigation under way arrived, or gave up: a refresh asked from now on reads the page on screen. */
export function settleMove(): void {
  moving = false
}

/** An address without its fragment: a move to an anchor of the page is no move to another page. */
const pageOf = (href: string): string => href.split('#')[0] ?? href

/** The address a refresh reads, and how many navigations had started when it began. */
export interface RefreshTurn {
  readonly here: string
  readonly at: number
}

/** The turn a refresh starting now reads at, or `undefined` while a navigation is under way. */
export const refreshTurn = (): RefreshTurn | undefined =>
  moving ? undefined : { here: window.location.href, at: moves }

/** Whether what a refresh read at `turn` is still of the page on screen: no navigation since, same address. */
export const stillOn = (turn: RefreshTurn): boolean =>
  !moving && moves === turn.at && pageOf(window.location.href) === pageOf(turn.here)
