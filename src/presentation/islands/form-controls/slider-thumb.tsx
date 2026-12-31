/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Slider } from '@base-ui/react/slider'
import { useCallback, type ReactElement } from 'react'
import { SLIDER_THUMB } from '@/presentation/design/slider-default-classes'

interface SliderThumbProps {
  /** Which value the thumb holds: 0 alone, or 0 and 1 for a range's two ends. */
  readonly index: number
  readonly label: string | undefined
  /** One of a range's two thumbs: its value is spoken alone, its name says which end. */
  readonly ofRange?: boolean
}

/** A range thumb's spoken value: the number, never Base UI's English "start range". */
const spokenValue = (formatted: string): string => formatted

/**
 * Base UI's `Slider.Thumb` renders an outer `<div>` plus a nested
 * `<input type="range">` (the `role="slider"` host). The wrapper div
 * carries the visual chrome; the ARIA range attributes Base UI leaves to
 * the native input are mirrored by `useSliderAriaSync`.
 *
 * `label` is mirrored into `aria-label` via Base UI's `getAriaLabel`
 * prop (the slider has no associated `<label>` element — label is
 * rendered as plain text above the control). A range thumb's label names
 * its end too, resolved on the server, so its value is spoken as the number
 * alone: Base UI's own range text appends English words ("start range") in
 * every page language. When `label` is missing Base UI accepts `null` to mean
 * "no label".
 */
export function SliderThumb({ index, label, ofRange = false }: SliderThumbProps): ReactElement {
  const resolvedLabel = label ?? ''
  const getAriaLabel = useCallback((): string => resolvedLabel, [resolvedLabel])
  return (
    <Slider.Thumb
      index={index}
      getAriaLabel={label === undefined ? null : getAriaLabel}
      {...(ofRange ? { getAriaValueText: spokenValue } : {})}
      className={SLIDER_THUMB}
      data-slot="slider-thumb"
    />
  )
}
