/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  SLIDER_CONTROL,
  SLIDER_LABEL,
  SLIDER_RANGE,
  SLIDER_ROOT,
  SLIDER_THUMB,
  SLIDER_TRACK,
  SLIDER_VALUE,
} from '@/presentation/design/slider-default-classes'
import { sliderStart } from './island-form-props'
import type { ReactElement } from 'react'

/*
 * The served slider wears the slider island's own recipe (shadcn/ui's `Slider`,
 * base-nova), so it and the mounted one cannot drift apart.
 */

/** Half the thumb's width (`size-3`): its centre's distance from either end at the range's ends. */
const HALF_THUMB = '0.375rem'

/**
 * How far along the track a value sits, as the mounted thumb sits: its edges
 * kept inside the track's ends (`thumbAlignment: edge`), so a value at an end
 * puts the thumb flush with that end.
 */
const placeOf = (fraction: number): string =>
  `calc(${HALF_THUMB} + (100% - 2 * ${HALF_THUMB}) * ${fraction})`

/** The thumb, centred on `place` along the track and across it, as Base UI places the mounted one. */
const thumbStyleAt = (place: string) =>
  ({ position: 'absolute', insetInlineStart: place, top: '50%', translate: '-50% -50%' }) as const

/** The fill: from the track's start to `end`, or between two thumbs. */
const fillStyle = (start: string | undefined, end: string) =>
  start === undefined
    ? ({ position: 'relative', height: 'inherit', width: end } as const)
    : ({
        position: 'absolute',
        height: 'inherit',
        insetInlineStart: start,
        width: `calc(${end} - ${start})`,
      } as const)

/** The caption row above the slider, as the island draws it: its label and, when asked, the value. */
function SliderCaption({
  label,
  value,
}: {
  readonly label: string
  readonly value: number | string | undefined
}): ReactElement {
  return (
    <div className="mb-2 flex items-center justify-between">
      <span className={SLIDER_LABEL}>{label}</span>
      {value !== undefined && <span className={SLIDER_VALUE}>{value}</span>}
    </div>
  )
}

/** The slider itself: the track, its fill and a thumb at each place. */
function SliderBody({
  places,
  fill,
}: {
  readonly places: readonly string[]
  readonly fill: ReturnType<typeof fillStyle>
}): ReactElement {
  return (
    <div
      data-slot="slider"
      data-orientation="horizontal"
      className={SLIDER_ROOT}
    >
      <div
        data-orientation="horizontal"
        className={SLIDER_CONTROL}
      >
        <div
          data-slot="slider-track"
          data-orientation="horizontal"
          className={SLIDER_TRACK}
        >
          <div
            data-slot="slider-range"
            data-orientation="horizontal"
            className={SLIDER_RANGE}
            style={fill}
          />
        </div>
        {places.map((place, index) => (
          <div
            key={index}
            data-slot="slider-thumb"
            className={SLIDER_THUMB}
            style={thumbStyleAt(place)}
          />
        ))}
      </div>
    </div>
  )
}

/** The fields a named slider submits: one value, or both ends, low first. */
function SubmittedFields({
  name,
  values,
}: {
  readonly name: string | undefined
  readonly values: readonly number[]
}): ReactElement | undefined {
  if (name === undefined) return undefined
  return (
    <>
      {values.map((value, index) => (
        <input
          key={index}
          type="hidden"
          name={name}
          value={String(value)}
        />
      ))}
    </>
  )
}

/**
 * The slider as the mounted one draws it, before its script loads: its caption,
 * the track filled and each thumb placed at its value, so nothing moves when it
 * mounts. One value fills from the start; a pair fills between its two thumbs.
 * With no value it stands where the mounted one starts, at 50 held inside its
 * range. A named slider already carries the fields it submits.
 */
export function SliderStandIn({
  className,
  label,
  showValue,
  range: [min, max],
  value,
  name,
}: {
  readonly className: string
  readonly label: string | undefined
  readonly showValue: boolean
  readonly range: readonly [unknown, unknown]
  readonly value: number | readonly [number, number] | undefined
  readonly name?: string | undefined
}): ReactElement {
  const low = typeof min === 'number' ? min : 0
  const high = typeof max === 'number' ? max : 100
  const values = Array.isArray(value)
    ? (value as readonly number[])
    : [(value as number | undefined) ?? sliderStart(50, low, high) ?? low]
  const places = values.map((v) => placeOf(high > low ? (v - low) / (high - low) : 0))
  const fillStart = places.length > 1 ? places[0] : undefined
  const fillEnd = places.at(-1) ?? placeOf(0)
  return (
    <div className={className}>
      {label !== undefined && (
        <SliderCaption
          label={label}
          value={showValue ? values.join(' – ') : undefined}
        />
      )}
      <SliderBody
        places={places}
        fill={fillStyle(fillStart, fillEnd)}
      />
      <SubmittedFields
        name={name}
        values={values}
      />
    </div>
  )
}
