/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SSR React components that render a single form field for the embedded
 * form output. Extracted from `form-renderer.tsx` so the sibling file
 * stays under the line cap and so the prefill / locked-prefill rendering
 * variants can grow independently of the form-document orchestration.
 */

/**
 * Resolved-field shape consumed by every input component below. Mirrors
 * the `ResolvedField` interface in `form-renderer.tsx`; kept structural
 * (no shared import) because both files re-derive it from the same
 * `Form` schema and circular imports would otherwise force a third
 * module purely for the type alias.
 */
import { sanitizeFormRichText } from '@/domain/kernel/sanitize/html-sanitization'
import { holdsHtmlTag } from '@/domain/models/app/forms/form-plain-answer-service'
import { lockedDateTimeParts } from './form-date-time-field'
import { AppointmentQuestion } from './form-field-appointment'
import { DateRangeInput, DurationInput } from './form-field-elements-date-time'
import {
  DateInput,
  isDesignField,
  MultiChoiceInput,
  SelectInput,
} from './form-field-elements-design'
import { FileInput, UserInput } from './form-field-elements-media'
import { CheckboxGroupInput } from './form-field-elements-other'
import { PlaceInput } from './form-field-elements-place'
import { MatrixInput, ScaleInput } from './form-field-elements-questions'
import { RankingInput } from './form-field-elements-ranking'
import { TextareaInput, RadioInput, TextInput } from './form-field-elements-text'
import { CheckboxInput, RatingInput, SectionHeading, zonedValue } from './form-field-elements-typed'
import { RichTextInput } from './form-field-rich-text'
import { SignatureInput } from './form-field-signature'
import { PictureChoiceInput } from './form-picture-choice'
import { RepeatGroup } from './form-repeat-group'
import { prefillValueToString } from './form-resolved-field'
import type { MatrixPrefill, ResolvedFormField, PrefillValue } from './form-resolved-field'

/**
 * Hidden submission input used when `inlinePrefill.lockPrefill: true` is
 * set on the host page-form component. Renders only an `<input
 * type="hidden">` (one per array element when the prefill is an array) so
 * the value is submitted but no UI surfaces; the field's `<label>` and
 * help text are intentionally suppressed because the submitter has no
 * opportunity to interact with them.
 *
 * Array-shaped prefill (e.g. multi-select tags inherited from `$parent`)
 * renders as multiple `<input type="hidden" name="tags">` entries — the
 * native browser form encoding then sends `tags=urgent&tags=backend`,
 * which Hono's `parseBody({ all: true })` expands into a `string[]` that
 * Postgres TEXT[] columns accept directly.
 */
const LockedHiddenInput = ({
  field,
  value,
  locked = false,
}: {
  readonly field: ResolvedFormField
  readonly value: PrefillValue
  /** A page's locked prefill: a duration rides in the parts its control posts too. */
  readonly locked?: boolean
}) => {
  // A range rides in its two dates wherever it is posted unseen; a hidden duration posts its seconds.
  const parts =
    locked || field.inputElement === 'date-range' ? lockedDateTimeParts(field, value) : undefined
  if (parts !== undefined) {
    return (
      <>
        {parts.map((part) => (
          <input
            key={part.name}
            type="hidden"
            name={part.name}
            value={part.value}
            data-locked-prefill="true"
          />
        ))}
      </>
    )
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return (
        <input
          type="hidden"
          name={field.name}
          value=""
          data-locked-prefill="true"
        />
      )
    }
    return (
      <>
        {value.map((entry, index) => (
          <input
            key={`${field.name}-${index}`}
            type="hidden"
            name={field.name}
            value={String(entry)}
            data-locked-prefill="true"
          />
        ))}
      </>
    )
  }
  return (
    <input
      type="hidden"
      name={field.name}
      value={String(value)}
      data-locked-prefill="true"
    />
  )
}

/**
 * React component for a single resolved form field. Hidden fields are
 * skipped entirely from the rendered output (their default values are
 * applied server-side at submit-time, so they never need a DOM input).
 *
 * When the host page supplies an `inlinePrefill` value for this field
 * AND `lockPrefill: true` is set, the field renders as a single
 * `<input type="hidden">` carrying the prefilled value — the submitter
 * cannot edit it and the server revalidates the parent on submit.
 *
 * When `lockPrefill` is false (or omitted), the prefilled value becomes
 * the input's `defaultValue` so the submitter sees it as the initial
 * value and can override it inline.
 */
/**
 * Dispatch a non-hidden, non-locked field to the right input component by its
 * `inputElement` discriminator — pulled out of `FormFieldElement` so it stays
 * under the max-lines-per-function cap. This is the leaf dispatcher.
 */

/** A section, a rating, a checkbox and a group of checkboxes: no labelled box. */
function dispatchAnswerlessOrScale(field: ResolvedFormField, defaultValue: string | undefined) {
  if (field.inputElement === 'section') return <SectionHeading field={field} />
  if (field.inputElement === 'rating') return <RatingInput {...{ field, defaultValue }} />
  if (field.inputElement === 'scale') return <ScaleInput {...{ field, defaultValue }} />
  if (field.inputElement === 'checkbox') return <CheckboxInput {...{ field, defaultValue }} />
  if (field.inputElement === 'checkboxes')
    return <CheckboxGroupInput {...{ field, defaultValue }} />
  return undefined
}

/** A single choice or a date, drawn by the design system; a set of choices, by the browser. */
function designOrNative(field: ResolvedFormField, defaultValue: string | undefined) {
  if (!isDesignField(field)) return <MultiChoiceInput {...{ field, defaultValue }} />
  if (field.inputElement === 'date') return <DateInput {...{ field, defaultValue }} />
  return <SelectInput {...{ field, defaultValue }} />
}

/** The questions answered in a text area: a long text, and rich text (whose editor replaces it). */
const TEXT_AREAS: Readonly<Record<string, typeof TextareaInput>> = {
  textarea: TextareaInput,
  'rich-text': RichTextInput,
}

function dispatchFieldInput(field: ResolvedFormField, defaultValue: string | undefined) {
  const f = field
  const dv = defaultValue
  const TextArea = TEXT_AREAS[f.inputElement]
  if (TextArea !== undefined) return <TextArea {...{ field: f, defaultValue: dv }} />
  if (f.inputElement === 'select' || f.inputElement === 'date') return designOrNative(f, dv)
  if (f.inputElement === 'radio')
    return (
      <RadioInput
        field={f}
        defaultValue={dv}
      />
    )
  if (f.inputElement === 'signature') return <SignatureInput field={f} />
  const item = dispatchAnswerlessOrScale(f, dv)
  if (item !== undefined) return item
  if (f.inputElement === 'file')
    return (
      <FileInput
        field={f}
        multiple={false}
      />
    )
  if (f.inputElement === 'file-multi')
    return (
      <FileInput
        field={f}
        multiple={true}
      />
    )
  if (f.inputElement === 'user')
    return (
      <UserInput
        field={f}
        defaultValue={dv}
      />
    )
  return (
    <TextInput
      field={f}
      defaultValue={dv}
    />
  )
}

/** A starting value as a matrix's answer: an object of statements, else none. */
const matrixAnswerOf = (value: PrefillValue | undefined): MatrixPrefill | undefined =>
  typeof value === 'object' && !Array.isArray(value) ? (value as MatrixPrefill) : undefined

/** A starting value as a ranking's order: a list, or its options written comma-separated. */
const rankingOrderOf = (value: PrefillValue | undefined): readonly string[] | undefined => {
  if (value === undefined || matrixAnswerOf(value) !== undefined) return undefined
  const order = Array.isArray(value) ? value.map(String) : String(value).split(',')
  const options = order.map((option) => option.trim()).filter((option) => option !== '')
  return options.length === 0 ? undefined : options
}

/**
 * A matrix, a ranking, a duration or a date range, drawn with the answer it
 * starts from (an edit, a resumed draft, a refused page, a starting value):
 * the matrix's statements checked, the ranking in that order and set, the
 * duration's hours and minutes, the range's two dates. Nothing for any other field.
 */
function shapedAnswerInput(field: ResolvedFormField, prefillValue: PrefillValue | undefined) {
  if (field.pictureChoice === true) {
    const value = prefillValue === undefined ? undefined : prefillValueToString(prefillValue)
    return (
      <PictureChoiceInput
        field={field}
        defaultValue={value}
      />
    )
  }
  if (field.inputElement === 'matrix')
    return (
      <MatrixInput
        field={field}
        value={matrixAnswerOf(prefillValue)}
      />
    )
  if (field.inputElement === 'duration')
    return <DurationInput {...{ field, value: prefillValue }} />
  if (field.inputElement === 'date-range')
    return <DateRangeInput {...{ field, value: prefillValue }} />
  if (field.place !== undefined) return <PlaceInput {...{ field, value: prefillValue }} />
  if (field.inputElement === 'ranking')
    return (
      <RankingInput
        field={field}
        order={rankingOrderOf(prefillValue)}
      />
    )
  return undefined
}

/**
 * A starting value as the control draws it. A rich-text answer (an edit, a
 * refused post, a resumed draft, a recalled answer) is cleaned by the one
 * canonical sanitizer each time it is drawn, so a value an older version
 * stored, or a crafted post, is drawn without what runs. A password is
 * never drawn again.
 */
const drawnValue = (field: ResolvedFormField, value: PrefillValue): string | undefined => {
  // A password is never drawn again: a refused post, a draft or an edit leaves its box empty.
  if (field.htmlInputType === 'password') return undefined
  const text = prefillValueToString(value)
  // Plain text is drawn as typed (a text area never reads it as markup); HTML is cleaned.
  return field.inputElement === 'rich-text' && holdsHtmlTag(text)
    ? sanitizeFormRichText(text)
    : text
}

export function FormFieldElement({
  field,
  prefillValue,
  lockPrefill,
}: {
  readonly field: ResolvedFormField
  readonly prefillValue: PrefillValue | undefined
  readonly lockPrefill: boolean
}) {
  // A repeating group draws each row's questions as this element draws any question.
  if (field.repeat !== undefined) {
    return (
      <RepeatGroup
        field={field}
        renderQuestion={(question, value) => (
          <FormFieldElement
            field={question}
            prefillValue={value}
            lockPrefill={false}
          />
        )}
      />
    )
  }
  if (field.hidden) {
    // A hidden field with a RESOLVED prefill value (e.g. `$query.ref` from the
    // form-level `prefill` map) must still carry that value into the submission —
    // render it as an `<input type="hidden">` so the runtime collects it and the
    // server writes it to the record. Without a prefill value
    // there is nothing to submit (the server applies any literal `defaultValue`
    // at submit-time), so render nothing.
    if (prefillValue !== undefined) {
      return (
        <LockedHiddenInput
          field={field}
          value={prefillValue}
        />
      )
    }
    return undefined
  }
  if (lockPrefill && field.prefillEditable !== true && prefillValue !== undefined) {
    return (
      <LockedHiddenInput
        field={field}
        value={prefillValue}
        locked
      />
    )
  }
  if (field.inputElement === 'appointment') return <AppointmentQuestion field={field} />
  const shaped = shapedAnswerInput(field, prefillValue)
  if (shaped !== undefined) return shaped
  const defaultValue = prefillValue !== undefined ? drawnValue(field, prefillValue) : undefined
  return dispatchFieldInput(field, zonedValue(field, defaultValue))
}
