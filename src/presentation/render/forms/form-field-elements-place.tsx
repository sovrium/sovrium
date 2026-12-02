/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A hosted form's address and location questions, each drawn with native
 * controls as a group named by the question: one box per address part with
 * its browser autofill hint, or a location's Latitude and Longitude number
 * boxes. Each box posts under `name[part]` (`name[street]`, `name[latitude]`),
 * which the server folds into the one answer, so a page without JavaScript
 * posts them as they are. The address search (`address-search` island) and
 * the « Use my location » button are added by script, over boxes that work
 * without it. A refusal is drawn under the group and marks it, as a duration's is.
 */

import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { FieldLabelText } from './form-answer-recall'
import {
  controlsOff,
  describedByHelpOf,
  FIELD_LABEL_CLASS,
  FIELD_WRAPPER_CLASS,
  fieldWrapperAttributes,
} from './form-field-chrome'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import type { PrefillValue, ResolvedFormField } from './form-resolved-field'
import type { ReactNode } from 'react'

/** The « Use my location » button: an outline button, as a repeating group's are. */
const DEVICE_BUTTON_CLASS = `${computeButtonDefaultClasses({ variant: 'outline', size: 'sm' })} w-fit`

/** The answer a group starts from, as its parts: an object, or a stored point `(lat,lng)`. */
const partsOf = (value: PrefillValue | undefined): Readonly<Record<string, unknown>> => {
  if (typeof value === 'string') {
    const point = /^\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)$/.exec(value)
    return point === null ? {} : { latitude: point[1], longitude: point[2] }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const parts = value as Readonly<Record<string, unknown>>
  // A point read back from a `geolocation` column: `{ x: latitude, y: longitude }`.
  return parts['x'] !== undefined && parts['latitude'] === undefined
    ? { latitude: parts['x'], longitude: parts['y'] }
    : parts
}

/** A part's starting text, or nothing. */
const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : undefined

/** One box of a group: its word above it, its input named `name[part]`. */
function PlaceBox({
  field,
  box,
  value,
}: {
  readonly field: ResolvedFormField
  readonly box: {
    readonly part: string
    readonly word: string
    readonly hint?: string
    readonly missing?: string
  }
  readonly value: string | undefined
}): ReactNode {
  const id = `field-${field.name}-${box.part}`
  const location = field.place?.kind === 'location'
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="text-sm"
      >
        {box.word}
      </label>
      <input
        id={id}
        name={`${field.name}[${box.part}]`}
        data-answer-of={field.name}
        data-place-part={box.part}
        {...(box.missing === undefined
          ? {}
          : { 'data-missing': box.missing.split('{label}').join(field.label) })}
        disabled={controlsOff(field)}
        defaultValue={value}
        {...(location
          ? {
              type: 'number',
              inputMode: 'decimal',
              step: 'any',
              min: box.part === 'latitude' ? -90 : -180,
              max: box.part === 'latitude' ? 90 : 180,
            }
          : { type: 'text', maxLength: 200, autoComplete: box.hint })}
      />
    </div>
  )
}

/** A hidden part: a picked suggestion's coordinates, a device reading's accuracy. */
function HiddenPart({
  field,
  part,
  value,
}: {
  readonly field: ResolvedFormField
  readonly part: string
  readonly value: string | undefined
}): ReactNode {
  return (
    <input
      type="hidden"
      name={`${field.name}[${part}]`}
      data-answer-of={field.name}
      data-place-part={part}
      disabled={controlsOff(field)}
      value={value ?? ''}
    />
  )
}

/** What a group draws beside its boxes: the address search, or the device button's place. */
function PlaceExtras({
  field,
  parts,
  after,
}: {
  readonly field: ResolvedFormField
  readonly parts: Readonly<Record<string, unknown>>
  /** The extras drawn after the boxes (the device button) rather than above them (the search). */
  readonly after: boolean
}): ReactNode {
  const { place } = field
  if (place?.search !== undefined) {
    if (after) return undefined
    return (
      <>
        <div
          data-island="form-field"
          data-island-props={JSON.stringify({
            kind: 'address-search',
            name: field.name,
            ...place.search,
          })}
        />
        <HiddenPart {...{ field, part: 'latitude', value: textOf(parts['latitude']) }} />
        <HiddenPart {...{ field, part: 'longitude', value: textOf(parts['longitude']) }} />
      </>
    )
  }
  if (place?.device === undefined || !after) return undefined
  // Shown by the page's script, which reads the device: without it, the boxes are typed.
  return (
    <>
      <button
        type="button"
        hidden
        className={DEVICE_BUTTON_CLASS}
        {...buttonSlotAttributes('sm')}
        data-place-device={field.name}
        data-device-unreadable={place.device.unreadable}
      >
        {place.device.label}
      </button>
      <HiddenPart {...{ field, part: 'accuracy', value: textOf(parts['accuracy']) }} />
    </>
  )
}

/**
 * An `address` question, or a `location` one (a standalone question, or a
 * table field bound to a `geolocation` column). `value` is the answer already
 * given (an edit, a resumed draft, a refused page, a starting value), drawn
 * back into its boxes.
 */
export function PlaceInput({
  field,
  value,
}: {
  readonly field: ResolvedFormField
  readonly value: PrefillValue | undefined
}): ReactNode {
  const legendId = `field-${field.name}-legend`
  const parts = partsOf(value)
  return (
    <div
      className={FIELD_WRAPPER_CLASS}
      {...fieldWrapperAttributes(field)}
      role="group"
      aria-labelledby={legendId}
      data-place-parts={field.place?.kind}
      {...describedByHelpOf(field)}
    >
      <div
        id={legendId}
        className={`form-field-legend ${FIELD_LABEL_CLASS}`}
      >
        <FieldLabelText field={field} />
        <RequiredMark required={field.required} />
      </div>
      <FormMediaItem media={field.media} />
      <PlaceExtras {...{ field, parts, after: false }} />
      <div className="flex flex-wrap gap-3">
        {(field.place?.boxes ?? []).map((box) => (
          <PlaceBox
            key={box.part}
            {...{ field, box, value: textOf(parts[box.part]) }}
          />
        ))}
      </div>
      <PlaceExtras {...{ field, parts, after: true }} />
      <HelpText field={field} />
    </div>
  )
}
