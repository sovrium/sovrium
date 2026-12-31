/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Values a spec reads to compute an EXPECTATION, read only once they mean
 * something.
 *
 * Two shapes of the same race: an expectation computed from a value that was
 * not ready yet. A measurement taken before the element is laid out (or while
 * an island re-renders it) reads `NaN` or `0`, and the assertion then compares
 * the right answer with `NaN`; a stored timestamp turned back into an instant
 * with `new Date(String(value))` loses its milliseconds when the driver handed
 * back a `Date`, whose string form stops at the second.
 */

import { expect, type Locator } from '@playwright/test'

/** Whether every value of a measurement is a finite number. */
export const isSettledMeasure = (values: Readonly<Record<string, number>>): boolean =>
  Object.values(values).length > 0 && Object.values(values).every(Number.isFinite)

/**
 * Read `measure` off `locator`'s element once it is laid out (a non-empty box)
 * and every number it returns is finite, polling until then. The returned
 * values are the first settled reading, so an expectation computed from them
 * is never `NaN`.
 *
 * @example
 *   const before = await measureSettled(badge, (element) => ({
 *     height: element.getBoundingClientRect().height,
 *     font: Number.parseFloat(getComputedStyle(element).fontSize),
 *   }))
 */
export async function measureSettled<T extends Readonly<Record<string, number>>>(
  locator: Locator,
  measure: (element: HTMLElement) => T,
  options: { readonly timeout?: number } = {}
): Promise<T> {
  let settled: T | undefined
  await expect
    .poll(
      async () => {
        const box = await locator.boundingBox()
        if (box === null || box.width === 0 || box.height === 0) return false
        const values = await locator.evaluate(measure)
        if (!isSettledMeasure(values)) return false
        settled = values
        return true
      },
      { message: 'the element never settled into a finite measurement', ...options }
    )
    .toBe(true)
  return settled as T
}

/**
 * The instant a stored timestamp names, to the millisecond: a `Date` the
 * driver returned keeps its milliseconds (its `String()` form drops them), a
 * number is epoch milliseconds, and a string is parsed as `new Date` parses it.
 * Throws on anything that names no instant, so a wrong read fails where it
 * happens rather than as an `Invalid Date` three lines later.
 */
export function instantOf(value: unknown): Date {
  const instant =
    value instanceof Date
      ? new Date(value.getTime())
      : typeof value === 'number'
        ? new Date(value)
        : new Date(String(value))
  if (Number.isNaN(instant.getTime())) {
    throw new TypeError(`instantOf: ${JSON.stringify(value)} names no instant`)
  }
  return instant
}
