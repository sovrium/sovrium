/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, type RefObject } from 'react'

/**
 * The bounds each thumb can reach: the slider's own for one thumb; for a
 * range, the low thumb up to the high one's value and the high one down to
 * the low one's, as the multi-thumb slider pattern asks, so a screen-reader
 * user hears why a thumb stops.
 */
const boundsOf = (
  index: number,
  value: number | readonly number[],
  range: readonly [number, number]
): readonly [number, number] => {
  if (!Array.isArray(value) || value.length < 2) return range
  return index === 0 ? [range[0], value[1] ?? range[1]] : [value[0] ?? range[0], range[1]]
}

/**
 * Write `aria-valuemin` / `aria-valuemax` on every thumb's
 * `<input type="range">` (each the `role="slider"` host). Base UI relies on
 * native min/max for the semantic value range but does NOT echo them as the
 * ARIA attribute literals, and a range thumb's reach moves with its sibling,
 * so they are written again whenever the value moves.
 */
export function useSliderAriaSync(
  controlRef: RefObject<HTMLElement | null>,
  range: readonly [number, number],
  value: number | readonly number[]
): void {
  const [min, max] = range
  useEffect(() => {
    controlRef.current?.querySelectorAll('input[type="range"]').forEach((input, index) => {
      const [low, high] = boundsOf(index, value, [min, max])
      input.setAttribute('aria-valuemin', String(low))
      input.setAttribute('aria-valuemax', String(high))
    })
  }, [controlRef, min, max, value])
}
