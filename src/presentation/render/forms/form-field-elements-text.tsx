/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The SSR text-entry controls of a form field: the text input, the textarea,
 * and the radio group, with the typed attributes a table
 * column adds.
 */

import { inputComponentTypeOf } from '@/presentation/design/field-control-attributes'
import { computeFormFieldClasses } from '@/presentation/design/form-layout-classes'
import {
  typedInputAttributes,
  withAdornment,
} from '@/presentation/render/elements/crud-form/crud-form-typed-input'
import { FieldLabelText } from './form-answer-recall'
import {
  controlsOff,
  ariaRequired,
  describedByHelpOf,
  FIELD_LABEL_CLASS,
  FIELD_WRAPPER_CLASS,
  fieldWrapperAttributes,
} from './form-field-chrome'
import { OtherChoice } from './form-field-elements-other'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { maskAttributesOf } from './form-mask-field'
import { FormMediaItem } from './form-media'
import { OptionStockNote } from './form-option-stock'
import { otherAnswerOf } from './form-other-answer'
import type { ResolvedFormField } from './form-resolved-field'
import type { ReactElement } from 'react'

export const TextareaInput = ({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}) => (
  <div
    className={FIELD_WRAPPER_CLASS}
    {...fieldWrapperAttributes(field)}
  >
    <label
      htmlFor={`field-${field.name}`}
      className={FIELD_LABEL_CLASS}
    >
      <FieldLabelText field={field} />
      <RequiredMark required={field.required} />
    </label>
    <FormMediaItem media={field.media} />
    <textarea
      id={`field-${field.name}`}
      data-component-type="textarea"
      name={field.name}
      required={field.required}
      {...ariaRequired(field.required)}
      {...describedByHelpOf(field)}
      disabled={controlsOff(field)}
      autoComplete={field.autocomplete}
      placeholder={field.placeholder || undefined}
      defaultValue={defaultValue ?? undefined}
    />
    <HelpText field={field} />
  </div>
)

/**
 * Radio-group input. Renders the field's `options[]` as a vertical list
 * of `<input type="radio">` controls — each with its own `<label>` so
 * Playwright's `getByLabel(optionLabel)` matches the individual option.
 *
 * Used both for `inputType: 'radio'` standalone fields AND for the
 * `inputType: 'select'` standalone field when the form uses
 * `layout: one-question` (one-question's auto-advance UX is built around
 * "click an option, advance" — a `<select>` dropdown does not surface a
 * stable per-option label and would force the runtime to fall back to
 * onChange + delay tricks). The form-renderer rewrites the inputElement
 * to `'radio'` for those select fields before dispatch.
 */
export const RadioInput = ({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}) => (
  <div
    className={`form-field form-field-radio ${computeFormFieldClasses()}`}
    role="radiogroup"
    aria-labelledby={`field-${field.name}-legend`}
    {...ariaRequired(field.required)}
    {...describedByHelpOf(field)}
    {...fieldWrapperAttributes(field)}
  >
    <div
      id={`field-${field.name}-legend`}
      className={`form-field-legend ${FIELD_LABEL_CLASS}`}
    >
      <FieldLabelText field={field} />
      <RequiredMark required={field.required} />
    </div>
    <FormMediaItem media={field.media} />
    {(field.options ?? []).map((option) => {
      const optionId = `field-${field.name}-${option.value}`
      // An option its condition withdraws is served hidden, disabled and unchosen.
      const withdrawn = option.withdrawn === true
      return (
        <div
          key={option.value}
          className="form-radio-option"
          hidden={withdrawn}
        >
          <input
            id={optionId}
            type="radio"
            name={field.name}
            value={option.value}
            required={field.required}
            disabled={controlsOff(field) || withdrawn || option.soldOut === true}
            defaultChecked={!withdrawn && option.soldOut !== true && defaultValue === option.value}
          />
          <label htmlFor={optionId}>
            {option.label}
            <OptionStockNote note={option.stockNote} />
          </label>
        </div>
      )
    })}
    <OtherChoice
      field={field}
      control="radio"
      typed={otherAnswerOf(field, defaultValue).typed}
    />
    <HelpText field={field} />
  </div>
)

export const TextInput = ({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}) => (
  <div
    className={FIELD_WRAPPER_CLASS}
    {...fieldWrapperAttributes(field)}
  >
    <label
      htmlFor={`field-${field.name}`}
      className={FIELD_LABEL_CLASS}
    >
      <FieldLabelText field={field} />
      <RequiredMark required={field.required} />
    </label>
    <FormMediaItem media={field.media} />
    {typedInput(
      field,
      <input
        id={`field-${field.name}`}
        type={field.htmlInputType}
        data-component-type={inputComponentTypeOf(field.htmlInputType)}
        name={field.name}
        required={field.required}
        {...ariaRequired(field.required)}
        {...describedByHelpOf(field)}
        {...typedAttributesOf(field)}
        {...secondsStepOf(field, defaultValue)}
        {...maskAttributesOf(field)}
        disabled={controlsOff(field)}
        readOnly={field.readOnly}
        autoComplete={field.autocomplete}
        placeholder={field.placeholder || undefined}
        defaultValue={defaultValue ?? undefined}
        {...colourBoxAttributesOf(field)}
      />
    )}
    <ColourPicker field={field} />
    <HelpText field={field} />
  </div>
)

/** A colour question's text box takes `#rrggbb` only: seven characters, a hash and six hex digits. */
const colourBoxAttributesOf = (field: ResolvedFormField) =>
  field.colourPicker === undefined
    ? {}
    : { inputMode: 'text' as const, pattern: '#[0-9a-fA-F]{6}', maxLength: 7 }

/**
 * The colour picker beside a colour question's box: unnamed, so it posts
 * nothing; the form's script copies what it picks into the box.
 */
function ColourPicker({ field }: { readonly field: ResolvedFormField }) {
  if (field.colourPicker === undefined) return undefined
  return (
    <input
      type="color"
      aria-label={field.colourPicker}
      data-colour-picker={field.name}
      disabled={controlsOff(field)}
    />
  )
}

/**
 * A table-bound number input with its unit (`€`, `%`) beside it, drawn by the
 * helper the page `form` component draws it with; any other input as is.
 */
function typedInput(field: ResolvedFormField, input: ReactElement): ReactElement {
  return field.column === undefined ? input : withAdornment(field.column, input)
}

/** A table-bound number input's `inputMode` / `step` / `min` / `max`; nothing otherwise. */
/** A time control starting from a value with seconds (`08:15:30`) takes seconds (`step="1"`). */
function secondsStepOf(
  field: ResolvedFormField,
  value: string | undefined
): { readonly step?: number } {
  return field.inputElement === 'time' && value?.length === 8 ? { step: 1 } : {}
}

function typedAttributesOf(field: ResolvedFormField): Readonly<Record<string, unknown>> {
  return field.column === undefined ? NO_TYPED_ATTRIBUTES : typedInputAttributes(field.column)
}
const NO_TYPED_ATTRIBUTES = {} as const
