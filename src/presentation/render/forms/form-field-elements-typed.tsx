/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only field
   parts, never part of client-side HMR; same rationale as the sibling
   `form-field-elements.tsx`. */

/**
 * The hosted-form parts that follow a TYPED column or carry no answer at all —
 * the required mark every label shares, the checkbox, the rating scale, and a
 * section's heading — split out of `form-field-elements.tsx` to keep that file
 * under its size cap.
 *
 * A hosted form document mounts no React island: the inline runtime
 * (`form-runtime.tsx`) is all the script it carries. So the rating here is the
 * `RatingScale` CONTRACT drawn with native radios rather than the island
 * itself — a radio group named by the label, one radio per rank named
 * "n of max", the same glyph and the same tones — and the runtime supplies the
 * two behaviours native radios lack: choosing the chosen rank again clears it,
 * and the glyphs up to the chosen rank are drawn filled.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { LOCAL_ZONE, toLocalInputValue } from '@/domain/kernel/time/zoned-datetime'
import { timeStartingValue } from '@/domain/models/app/forms/form-date-time-answer-service'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import {
  computeRatingGlyphClasses,
  computeRatingRankClasses,
  computeRatingRowClasses,
  DEFAULT_RATING_MAX,
} from '@/presentation/design/cell-affordances-default-classes'
import {
  computeFormFieldClasses,
  computeFormGroupLabelClasses,
  computeFormHelpTextClasses,
  computeFormRequiredMarkClasses,
} from '@/presentation/design/form-layout-classes'
import {
  computeFormCheckboxClasses,
  computeFormCheckboxFieldClasses,
  computeFormCheckboxTextClasses,
} from '@/presentation/design/forms-default-classes'
import { RatingGlyph } from '@/presentation/design/rating-glyph'
import { renderEnv } from '@/presentation/render/page/render-env'
import { FieldLabelText } from './form-answer-recall'
import {
  controlsOff,
  ariaRequired,
  describedByHelpOf,
  FIELD_LABEL_CLASS,
  fieldWrapperAttributes,
} from './form-field-chrome'
import { DescriptionText, HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import { OptionalMark } from './form-optional-mark'
import { useOptionalWord } from './form-optional-word'
import type { ResolvedFormField } from './form-resolved-field'

/**
 * The mark beside a required field's label. `aria-hidden` because the control
 * itself carries `aria-required`, so a screen reader already announces it; the
 * leading space keeps the mark off the last word of the label. The inline
 * runtime adds and removes the same span when a `requiredWhen` rule flips. In
 * a form that marks its optional fields, the optional word stands in its place.
 */
export function RequiredMark({ required }: { readonly required: boolean }) {
  // A form marking its optional fields (`display.requiredMark: optional`) writes
  // its word after each optional label and draws no `*`.
  const optionalWord = useOptionalWord()
  if (optionalWord !== undefined) {
    return required ? undefined : <OptionalMark word={optionalWord} />
  }
  if (!required) return undefined
  return (
    <span
      className={computeFormRequiredMarkClasses()}
      data-required-mark="true"
      aria-hidden="true"
    >
      {' *'}
    </span>
  )
}

const CHECKBOX_FIELD_CLASS = `form-field form-field-checkbox ${computeFormCheckboxFieldClasses()}`
const CHECKBOX_TEXT_CLASS = computeFormCheckboxTextClasses()
const CHECKBOX_CLASS = computeFormCheckboxClasses()

/**
 * A `checkbox` column or field, laid out horizontally: the box first, on the
 * label's first line, then the label (which checks it) with the help text under
 * it. A checked box sends `true`; an unchecked one sends nothing, as a browser
 * posts no unchecked box.
 */
export function CheckboxInput({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}) {
  return (
    <div
      className={CHECKBOX_FIELD_CLASS}
      {...fieldWrapperAttributes(field)}
    >
      <input
        id={`field-${field.name}`}
        type="checkbox"
        data-component-type="checkbox"
        name={field.name}
        value="true"
        required={field.required}
        {...ariaRequired(field.required)}
        {...describedByHelpOf(field)}
        disabled={controlsOff(field)}
        defaultChecked={defaultValue === 'true'}
        className={CHECKBOX_CLASS}
      />
      <div className={CHECKBOX_TEXT_CLASS}>
        <label
          htmlFor={`field-${field.name}`}
          className={FIELD_LABEL_CLASS}
        >
          <FieldLabelText field={field} />
          <RequiredMark required={field.required} />
        </label>
        <FormMediaItem media={field.media} />
        <HelpText field={field} />
      </div>
    </div>
  )
}

/**
 * Classes of a filled and of a hollow glyph, the pair the runtime repaints
 * with. Each mark is at least 24 pixels square, the target a finger or a
 * pointer needs, whatever size the glyph itself is drawn at.
 */
const RATING_TARGET = 'inline-flex min-h-6 min-w-6 items-center justify-center leading-none'
const RATING_GLYPH_CLASS = {
  filled: `${RATING_TARGET} ${computeRatingGlyphClasses({ filled: true })}`,
  hollow: `${RATING_TARGET} ${computeRatingGlyphClasses({ filled: false })}`,
} as const

/** A rank's classes: the ring its transparent radio cannot draw on keyboard focus. */
const RATING_RANK_CLASS = computeRatingRankClasses()

/** One rank of the scale: a native radio laid over its glyph, named "n of max". */
function RatingRank(props: {
  readonly field: ResolvedFormField
  readonly rank: number
  readonly ranks: number
  readonly current: number
  readonly style: string | undefined
  /** The mark's name in the page language, `{rank}` and `{max}` filled in. */
  readonly markOf: string
}) {
  const { field, rank, ranks, current, style } = props
  const filled = rank <= current
  return (
    <label className={RATING_RANK_CLASS}>
      <input
        type="radio"
        name={field.name}
        value={String(rank)}
        aria-label={fillPlaceholders(props.markOf, { rank, max: ranks })}
        required={field.required}
        disabled={controlsOff(field)}
        defaultChecked={rank === current}
        className="absolute inset-0 m-0 cursor-pointer opacity-0"
      />
      <span
        aria-hidden="true"
        data-rating-glyph="true"
        data-filled={filled ? 'true' : 'false'}
        className={filled ? RATING_GLYPH_CLASS.filled : RATING_GLYPH_CLASS.hollow}
      >
        <RatingGlyph style={style} />
      </span>
    </label>
  )
}

/**
 * A `rating` column as a radio group of one choice per rank up to its `max`.
 * An unanswered group sends nothing — a browser posts no unchecked radio — so
 * the column stores NULL, never 0, which its `CHECK (col >= 1)` would refuse.
 *
 * @cssPart form:rating
 */
export function RatingInput({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}) {
  const marks = field.ratingMarks ?? {
    max: field.column?.max ?? DEFAULT_RATING_MAX,
    style: field.column?.ratingStyle,
    markOf: '{rank} of {max}',
  }
  const ranks = marks.max
  const score = Number(defaultValue)
  const current = Number.isFinite(score) ? score : 0
  const legendId = `field-${field.name}-legend`
  return (
    <div
      className={`form-field form-field-rating ${computeFormFieldClasses()}`}
      {...fieldWrapperAttributes(field)}
    >
      <div
        id={legendId}
        className={`form-field-legend ${FIELD_LABEL_CLASS}`}
      >
        <FieldLabelText field={field} />
        <RequiredMark required={field.required} />
      </div>
      <FormMediaItem media={field.media} />
      <span
        role="radiogroup"
        aria-labelledby={legendId}
        {...ariaRequired(field.required)}
        {...describedByHelpOf(field)}
        data-rating-scale="true"
        data-rating-filled-class={RATING_GLYPH_CLASS.filled}
        data-rating-hollow-class={RATING_GLYPH_CLASS.hollow}
        className={`${computeRatingRowClasses()} w-fit`}
      >
        {Array.from({ length: ranks }, (_unused, index) => (
          <RatingRank
            key={index + 1}
            field={field}
            rank={index + 1}
            ranks={ranks}
            current={current}
            style={marks.style}
            markOf={marks.markOf}
          />
        ))}
      </span>
      <HelpText field={field} />
    </div>
  )
}

/**
 * A `kind: section` entry: its heading and its description, where it was
 * declared. It holds no control, so it adds nothing to what the form sends.
 * The form title is the page's `h1`, so a section is an `h2` — or an `h3`
 * inside a multi-step form, whose step title already takes the `h2`.
 */
export function SectionHeading({ field }: { readonly field: ResolvedFormField }) {
  const Heading = field.sectionLevel === 3 ? 'h3' : 'h2'
  return (
    <div
      className="form-section"
      data-form-section={field.name}
      {...fieldWrapperAttributes(field)}
    >
      {field.label !== '' && (
        <Heading className={`form-section-heading ${computeFormGroupLabelClasses()}`}>
          <FieldLabelText field={field} />
        </Heading>
      )}
      <DescriptionText
        html={field.helpTextHtml ?? ''}
        recall={field.recall}
        className={`form-section-description ${computeFormHelpTextClasses()}`}
      />
      <FormMediaItem media={field.media} />
    </div>
  )
}

/** A value a `datetime-local` control holds already: a wall-clock minute, no zone. */
const WALL_CLOCK_MINUTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

/**
 * The value a date-and-time control starts from. Whatever a `datetime` field
 * starts from — `$now`, a literal instant, a query parameter — is an instant,
 * which the browser's control refuses; it is written as that instant's
 * wall-clock minute in the column's `timeZone` (the app's when it names
 * none), at the offset in force at that instant, so a November value reads
 * winter time even on a summer day. A wall-clock minute already (a resumed
 * draft) is kept as it is. A time read from a `time` column (`08:15:00`)
 * starts from `08:15`, or from `08:15:30` when it holds seconds, so a value
 * sent back untouched is the value stored; every other value passes through.
 */
export function zonedValue(
  field: ResolvedFormField,
  value: string | undefined
): string | undefined {
  if (field.inputElement === 'time' && value !== undefined) return timeStartingValue(value)
  if (field.inputElement !== 'datetime-local' || value === undefined) return value
  if (WALL_CLOCK_MINUTE.test(value)) return value
  // A `local` column is drawn on the operator clock, the one a post without the script is read on.
  const declared = field.column?.timeZone
  const zone = declared === undefined || declared === LOCAL_ZONE ? undefined : declared
  return toLocalInputValue(value, zone ?? parseSovriumTimezone(renderEnv()).zoneId)
}
