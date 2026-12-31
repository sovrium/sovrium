/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A hosted form's duration and date-range questions, each drawn with native
 * controls as a group named by the question: a duration's Hours and Minutes
 * number boxes, a range's Start and End date boxes, each box named by its own
 * word. Each box posts under `name[part]` (`name[hours]`, `name[start]`), which
 * the server folds into the one answer, so a page without JavaScript posts
 * them as they are. A refusal is drawn under the group and marks it, as a
 * matrix's is.
 */

import {
  durationParts,
  keptSecondsOf,
  rangeParts,
} from '@/domain/models/app/forms/form-date-time-answer-service'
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

/** One box of a group: its own word above it, its input named `name[part]`. */
interface PartBox {
  readonly part: string
  readonly word: string
  readonly value: string | undefined
  readonly attributes: Readonly<Record<string, string | number | boolean>>
}

/** The group a duration or a range is drawn as, named by its legend, its two boxes side by side. */
function PartsGroup({
  field,
  boxes,
  kept,
}: {
  readonly field: ResolvedFormField
  readonly boxes: readonly [PartBox, PartBox]
  readonly kept?: ReactNode
}): ReactNode {
  const legendId = `field-${field.name}-legend`
  return (
    <div
      className={FIELD_WRAPPER_CLASS}
      {...fieldWrapperAttributes(field)}
      role="group"
      aria-labelledby={legendId}
      data-date-parts={field.dateParts?.kind}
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
      <div className="flex flex-wrap gap-3">
        {boxes.map((box) => {
          const id = `field-${field.name}-${box.part}`
          return (
            <div
              key={box.part}
              className="flex flex-col gap-1.5"
            >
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
                data-date-part={box.part}
                disabled={controlsOff(field)}
                defaultValue={box.value}
                {...box.attributes}
              />
            </div>
          )
        })}
      </div>
      {kept}
      <HelpText field={field} />
    </div>
  )
}

/** A starting value's seconds: a whole number, or one written as digits. */
const secondsOf = (value: PrefillValue | undefined): number | undefined => {
  const seconds = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof seconds === 'number' && Number.isInteger(seconds) && seconds >= 0
    ? seconds
    : undefined
}

/** A number box of a duration, from 0 to its `max`. */
const numberBox = (max: number) => ({
  type: 'number',
  inputMode: 'numeric',
  min: 0,
  max,
  step: 1,
})

/**
 * The hidden part holding a starting value that is not whole minutes (`90`):
 * sent back while the boxes still say its hours and minutes, it keeps the
 * value as stored. The server honours it only against the starting value it
 * offers itself.
 */
function KeptSeconds({
  field,
  seconds,
}: {
  readonly field: ResolvedFormField
  readonly seconds: number | undefined
}) {
  const kept = keptSecondsOf(seconds)
  if (kept === undefined || kept % 60 === 0) return undefined
  return (
    <input
      type="hidden"
      name={`${field.name}[kept]`}
      data-answer-of={field.name}
      data-date-part="kept"
      disabled={controlsOff(field)}
      value={String(kept)}
    />
  )
}

/**
 * A `duration` question: Hours (0 to 9999) and Minutes (0 to 59), stored as
 * the whole number of seconds. `value` is the answer already given (an edit, a
 * resumed draft, a starting value), drawn back as its hours and minutes, its
 * seconds kept apart when it holds some.
 */
export function DurationInput({
  field,
  value,
}: {
  readonly field: ResolvedFormField
  readonly value: PrefillValue | undefined
}) {
  const seconds = secondsOf(value)
  const parts = seconds === undefined ? undefined : durationParts(seconds)
  const words = field.dateParts
  return (
    <PartsGroup
      field={field}
      kept={
        <KeptSeconds
          field={field}
          seconds={seconds}
        />
      }
      boxes={[
        {
          part: 'hours',
          word: words?.first ?? 'Hours',
          value: parts === undefined ? undefined : String(parts.hours),
          attributes: numberBox(9999),
        },
        {
          part: 'minutes',
          word: words?.second ?? 'Minutes',
          value: parts === undefined ? undefined : String(parts.minutes),
          attributes: numberBox(59),
        },
      ]}
    />
  )
}

/**
 * A `date-range` question, or a table field with `rangeEnd`: a Start and an
 * End date, stored as `{ start, end }` or written into the two columns. The
 * runtime keeps the End box's earliest date on the Start (`min`). A required
 * range requires both boxes.
 */
export function DateRangeInput({
  field,
  value,
}: {
  readonly field: ResolvedFormField
  readonly value: PrefillValue | undefined
}) {
  const parts = rangeParts(value)
  const dateBox = { type: 'date', required: field.required }
  const words = field.dateParts
  return (
    <PartsGroup
      field={field}
      boxes={[
        {
          part: 'start',
          word: words?.first ?? 'Start',
          value: parts?.start,
          attributes: dateBox,
        },
        {
          part: 'end',
          word: words?.second ?? 'End',
          value: parts?.end,
          attributes: parts === undefined ? dateBox : { ...dateBox, min: parts.start },
        },
      ]}
    />
  )
}
