/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Slider } from '@base-ui/react/slider'
import { useCallback, useRef, useState } from 'react'
import { cn } from '@/presentation/design/class-merge'
import {
  SLIDER_CONTROL,
  SLIDER_LABEL,
  SLIDER_RANGE,
  SLIDER_ROOT,
  SLIDER_TRACK,
  SLIDER_VALUE,
} from '@/presentation/design/slider-default-classes'
import { useLazySharedFilterPublisher } from '@/presentation/islands/hooks/use-lazy-shared-filter-publisher'
import { useSliderAriaSync } from './slider-aria-sync'
import { SliderThumb } from './slider-thumb'
import type { SharedFilterPublisherConfig } from '@/presentation/islands/hooks/use-shared-filter-publisher'
import type { ReactElement } from 'react'

/** The caption row above the slider: its label and, when asked, the value. */
function SliderCaption({
  label,
  value,
}: {
  readonly label: string
  readonly value: string | undefined
}): ReactElement {
  return (
    <div className="mb-2 flex items-center justify-between">
      <span className={SLIDER_LABEL}>{label}</span>
      {value !== undefined && <span className={SLIDER_VALUE}>{value}</span>}
    </div>
  )
}

/** shadcn/ui's slider track and the range filling it. */
function SliderRail(): ReactElement {
  return (
    <Slider.Track
      className={SLIDER_TRACK}
      data-slot="slider-track"
    >
      <Slider.Indicator
        className={SLIDER_RANGE}
        data-slot="slider-range"
      />
    </Slider.Track>
  )
}

/** One value, or a range's two ends, low first. */
type SliderValue = number | readonly number[]

interface SliderIslandProps {
  readonly min?: number
  readonly max?: number
  readonly step?: number
  /** One number draws one thumb; a pair `[low, high]` draws two. */
  readonly defaultValue?: SliderValue
  readonly showValue?: boolean
  readonly disabled?: boolean
  readonly label?: string
  /** The form field the value is submitted under: once, or for a range twice, low first. */
  readonly name?: string
  /** A range's two thumb names, the label and its end, resolved on the server. */
  readonly thumbNames?: readonly string[]
  readonly className?: string
  readonly id?: string
  readonly 'data-testid'?: string
  /** The channel the control publishes on: one condition or param, or a range's two ends. */
  readonly publishes?: SharedFilterPublisherConfig
}

/**
 * The slider's shown value, and the change handler that tracks it. A slider
 * with `publishes` publishes once the reader moves it: resting at its default
 * it narrows nothing. A range publishes its two ends together.
 */
function useSliderValue(
  defaultValue: SliderValue,
  publishes: SharedFilterPublisherConfig | undefined
): readonly [SliderValue, (val: number | readonly number[]) => void] {
  const [value, setValue] = useState<SliderValue>(defaultValue)
  const publish = useLazySharedFilterPublisher(publishes)
  const handleValueChange = useCallback(
    (val: number | readonly number[]) => {
      const next = Array.isArray(defaultValue)
        ? (val as readonly number[])
        : Array.isArray(val)
          ? (val[0] ?? (defaultValue as number))
          : (val as number)
      setValue(next)
      publish(Array.isArray(next) ? next.map(String) : next)
    },
    [defaultValue, publish]
  )
  return [value, handleValueChange] as const
}

/**
 * The thumbs' edges sit inside the track's ends, as shadcn sets them, and a
 * range's two thumbs never cross: each stops at the other.
 */
const THUMB_BEHAVIOUR = { thumbAlignment: 'edge', thumbCollisionBehavior: 'none' } as const

/** The caption's value: one number, or a range's two ends. */
const shownValue = (value: SliderValue): string =>
  Array.isArray(value) ? value.join(' – ') : String(value)

/** One thumb per end, each named by its end on a range, else by the slider's label. */
function SliderThumbs({
  count,
  names,
  label,
}: {
  readonly count: number
  readonly names: readonly string[] | undefined
  readonly label: string | undefined
}): ReactElement {
  return (
    <>
      {Array.from({ length: count }, (_end, index) => (
        <SliderThumb
          key={index}
          index={index}
          label={names?.[index] ?? label}
          ofRange={count > 1}
        />
      ))}
    </>
  )
}

/** The fields a named slider submits: one value, or both ends, low first. */
function SubmittedFields({
  name,
  value,
}: {
  readonly name: string | undefined
  readonly value: SliderValue
}): ReactElement | undefined {
  if (name === undefined) return undefined
  const values = Array.isArray(value) ? value : [value]
  return (
    <>
      {values.map((end, index) => (
        <input
          key={index}
          type="hidden"
          name={name}
          value={String(end)}
          readOnly
        />
      ))}
    </>
  )
}

/**
 * Slider island — Base UI `Slider`, drawn on shadcn/ui's `Slider` anatomy:
 * `data-slot="slider"`, `slider-track`, `slider-range` and `slider-thumb`, the
 * thumb aligned to the track's edges as shadcn sets it.
 *
 * Supports keyboard interaction (arrow keys, Home/End), configurable
 * min/max/step, and optional value display label.
 */
export default function SliderIsland({
  min = 0,
  max = 100,
  step = 1,
  defaultValue = 50,
  showValue = false,
  disabled = false,
  label,
  name,
  thumbNames,
  className,
  id,
  'data-testid': testId,
  publishes,
}: SliderIslandProps): ReactElement {
  const [value, handleValueChange] = useSliderValue(defaultValue, publishes)
  const controlRef = useRef<HTMLDivElement>(null)
  useSliderAriaSync(controlRef, [min, max], value)
  return (
    <div
      className={cn(className)}
      id={id}
      data-testid={testId}
    >
      {label && (
        <SliderCaption
          label={label}
          value={showValue ? shownValue(value) : undefined}
        />
      )}
      <Slider.Root
        defaultValue={defaultValue}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={handleValueChange}
        {...THUMB_BEHAVIOUR}
        className={SLIDER_ROOT}
        data-slot="slider"
      >
        <Slider.Control
          ref={controlRef}
          className={SLIDER_CONTROL}
        >
          <SliderRail />
          <SliderThumbs
            count={Array.isArray(defaultValue) ? defaultValue.length : 1}
            names={thumbNames}
            label={label}
          />
        </Slider.Control>
      </Slider.Root>
      <SubmittedFields
        name={name}
        value={value}
      />
    </div>
  )
}
