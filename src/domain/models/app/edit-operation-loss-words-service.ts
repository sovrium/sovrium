/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of what holds a change back, in the two languages of the desktop
 * window. A model and a terminal read the English ones, which are the ones an
 * answer carries; the French ones travel beside them, under a symbol, so no
 * answer ever prints them and no digest of a plan changes with them. Pure.
 */

const FRENCH: unique symbol = Symbol('sovrium.loss.in-french')

/** The words of one loss, its French ones beside them. */
export interface LossWords {
  readonly what: string
  readonly [FRENCH]?: string
}

/** One loss named in English, and in French for the window that speaks it. */
export const inBoth = (what: string, french: string): LossWords => ({ what, [FRENCH]: french })

/** What `loss` is called in French; its own words where it has no French ones. */
export const frenchOf = (loss: LossWords): string => loss[FRENCH] ?? loss.what

/** The words of values lost in part alone, the nearest the change can hold staying in their place. */
export const lostInPart = (loss: LossWords): LossWords =>
  inBoth(`${loss.what} (in part)`, `${frenchOf(loss)} (en partie)`)

/** The words of `loss` alone, its French ones kept. */
export const wordsOfLoss = (loss: LossWords): LossWords =>
  loss[FRENCH] === undefined ? { what: loss.what } : inBoth(loss.what, loss[FRENCH])
