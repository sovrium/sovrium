/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only field
   components, never part of client-side HMR; same rationale as the sibling
   form-field-elements.tsx. */

/**
 * The two fields of a server-rendered form drawn by the design system rather
 * than by the browser: a choice, as the Select, and a date, as the date
 * picker. The server writes each one's skeleton (see
 * `elements/form-control-skeletons`) inside a `form-field` island host, and
 * the island mounts the real control over it; the page only loads the island
 * runtime when the form carries such a field (`formNeedsFieldIslands`).
 */

import {
  computeComboboxChipClasses,
  computeComboboxChipsClasses,
} from '@/presentation/design/select-default-classes'
import {
  ChoiceSelectSkeleton,
  DateBoxSkeleton,
} from '@/presentation/render/elements/form-control-skeletons'
import { FieldLabelText } from './form-answer-recall'
import {
  controlsOff,
  FIELD_LABEL_CLASS,
  FIELD_WRAPPER_CLASS,
  fieldWrapperAttributes,
  helpTextIdOf,
} from './form-field-chrome'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import type { ResolvedFormField } from './form-resolved-field'
import type { Form } from '@/domain/models/app/forms'
import type { ReactElement, ReactNode } from 'react'

/** The field's label, bound to its control by id, its required mark, and its media under it. */
function FieldLabel({
  field,
  id,
}: {
  readonly field: ResolvedFormField
  /** Its own id, when an island's control is named by it rather than by `for`. */
  readonly id?: string
}): ReactElement {
  return (
    <>
      <label
        {...(id === undefined ? {} : { id })}
        htmlFor={`field-${field.name}`}
        className={FIELD_LABEL_CLASS}
      >
        <FieldLabelText field={field} />
        <RequiredMark required={field.required} />
      </label>
      <FormMediaItem media={field.media} />
    </>
  )
}

/** The `form-field` island host: the props it mounts with, around the skeleton it replaces. */
function FieldIslandHost({
  props,
  children,
}: {
  readonly props: Readonly<Record<string, unknown>>
  readonly children: ReactNode
}): ReactElement {
  return (
    <div
      data-island="form-field"
      data-island-props={JSON.stringify(props)}
    >
      {children}
    </div>
  )
}

/**
 * Single-choice field: the Select.
 *
 * Its leading "no answer" choice (value `''`, labelled by the field's
 * `placeholder`) is not decoration — it is what lets a choice express "no
 * answer". Without it the first option would read as chosen before the visitor
 * touched the page: someone who submitted without opening the list would be
 * recorded as having picked it. That is silently WRONG data rather than
 * missing data, and `required` could not catch it.
 *
 * - On an OPTIONAL field it LEADS the list and is drawn ALWAYS, not only while
 *   nothing is chosen: "the empty choice leads the list; it is chosen only when
 *   nothing else resolves". A REQUIRED field lists only its real options; its
 *   placeholder is the trigger's text until a choice is made.
 * - The held value falls back to `''`, never to the first option. A resolved
 *   prefill or literal default still wins outright, which keeps the prefill
 *   contract intact.
 * - The value rides a named input the browser validates, so a required choice
 *   left unanswered is `valueMissing`, exactly as an empty `<select>` was.
 */
export function SelectInput({
  field,
  defaultValue,
  wrapper,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
  /** The wrapper's own class and markers, when the field has them (a user picker). */
  readonly wrapper?: {
    readonly className: string
    readonly attributes: Readonly<Record<string, string>>
  }
}): ReactElement {
  // The island lists every option and follows the runtime's withdrawals; the
  // skeleton (and a page without JavaScript) offers what the served values do.
  const options = choicesOf(field)
  const offered = offeredChoicesOf(field)
  const value = offered.some((option) => option.value === defaultValue) ? (defaultValue ?? '') : ''
  const describedBy = helpTextIdOf(field)
  return (
    <div
      className={wrapper?.className ?? FIELD_WRAPPER_CLASS}
      {...wrapper?.attributes}
      {...fieldWrapperAttributes(field)}
    >
      <FieldLabel field={field} />
      <FieldIslandHost
        props={{
          kind: 'select',
          id: `field-${field.name}`,
          name: field.name,
          value,
          options,
          emptyLabel: field.placeholder,
          required: field.required,
          ...(describedBy === undefined ? {} : { describedBy }),
        }}
      >
        <ChoiceSelectSkeleton
          id={`field-${field.name}`}
          name={field.name}
          value={value}
          options={offered}
          emptyLabel={field.placeholder}
          required={field.required}
          describedBy={describedBy}
          disabled={controlsOff(field)}
        />
      </FieldIslandHost>
      <HelpText field={field} />
    </div>
  )
}

/** One option as a control takes it. */
type ChoiceOption = { readonly value: string; readonly label: string }

/** Every option a field lists, as a control takes them. */
const choicesOf = (field: ResolvedFormField): readonly ChoiceOption[] =>
  (field.options ?? []).map((option) => ({ value: option.value, label: option.label }))

/** The options a field offers on the values it is served with. */
const offeredChoicesOf = (field: ResolvedFormField): readonly ChoiceOption[] =>
  choicesOf(field).filter((_, index) => (field.options ?? [])[index]?.withdrawn !== true)

/** The values a set starts with: a prefill or default joined by commas, split back. */
const valuesOf = (defaultValue: string | undefined): readonly string[] =>
  (defaultValue ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '')

/**
 * The server's stand-in for a set of choices, until the island mounts: each
 * chosen value as a chip, and one hidden input per value under the field's
 * name, so a form served without its script still posts the set it starts on.
 */
function ChipsSkeleton({
  field,
  values,
}: {
  readonly field: ResolvedFormField
  readonly values: readonly string[]
}): ReactElement {
  const labelOf = (value: string): string =>
    field.options?.find((option) => option.value === value)?.label ?? value
  return (
    <div
      className={computeComboboxChipsClasses()}
      aria-hidden="true"
      // Names the field until the island mounts, so a refusal is drawn under it.
      data-answer-of={field.name}
    >
      {values.map((value) => (
        <span
          key={value}
          className={computeComboboxChipClasses()}
        >
          {labelOf(value)}
          <input
            type="hidden"
            name={field.name}
            value={value}
            disabled={controlsOff(field)}
          />
        </span>
      ))}
    </div>
  )
}

/**
 * A set of choices — a `multi-select` column: the design system's combobox
 * holding a set, each chosen value a
 * removable chip (the `select` island, searchable, with chips). It submits each
 * chosen value under the field's name, which the form's runtime gathers into a
 * list as it gathers any repeated name.
 */
export function ChipsInput({
  field,
  defaultValue,
  wrapper,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
  /** The wrapper's own class and markers, when the field has them (a user picker). */
  readonly wrapper?: {
    readonly className: string
    readonly attributes: Readonly<Record<string, string>>
  }
}): ReactElement {
  const offered = new Set(offeredChoicesOf(field).map((option) => option.value))
  const values = valuesOf(defaultValue).filter(
    (value) => field.optionsWithdrawn === undefined || offered.has(value)
  )
  return (
    <div
      className={wrapper?.className ?? FIELD_WRAPPER_CLASS}
      {...wrapper?.attributes}
      {...fieldWrapperAttributes(field)}
    >
      <FieldLabel
        field={field}
        id={`field-${field.name}-label`}
      />
      <div
        data-island="select"
        data-island-props={JSON.stringify({
          options: choicesOf(field),
          searchable: true,
          multiple: true,
          chips: true,
          name: field.name,
          defaultValues: values,
          // Named by the label: a recall the runtime refills there names the control too.
          labelledBy: `field-${field.name}-label`,
          placeholder: field.placeholder,
          disabled: controlsOff(field),
        })}
      >
        <ChipsSkeleton
          field={field}
          values={values}
        />
      </div>
      <HelpText field={field} />
    </div>
  )
}

/** A `multi-select` column: a set of choices, drawn as {@link ChipsInput}. */
export function MultiChoiceInput({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}): ReactElement {
  return (
    <ChipsInput
      field={field}
      defaultValue={defaultValue}
    />
  )
}

/**
 * A `date` field: the date picker — a box typed in the PAGE's date format,
 * with the calendar beside it — never the browser's date input, which follows
 * the browser's locale and draws the browser's control. The day is held, and
 * submitted, as `YYYY-MM-DD` by a named input beside the box.
 */
export function DateInput({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}): ReactElement {
  const value = defaultValue ?? ''
  const pickLabel = field.pickDateLabel ?? 'Pick a date'
  return (
    <div
      className={FIELD_WRAPPER_CLASS}
      {...fieldWrapperAttributes(field)}
    >
      <FieldLabel field={field} />
      <FieldIslandHost
        props={{
          kind: 'date',
          id: `field-${field.name}`,
          name: field.name,
          value,
          required: field.required,
          ...(field.placeholder === '' ? {} : { placeholder: field.placeholder }),
          uiStrings: {
            ...field.dateWords,
            'datePicker.pick': pickLabel,
            'datePicker.choose': field.chooseDateLabel ?? 'Choose date',
          },
        }}
      >
        <DateBoxSkeleton
          id={`field-${field.name}`}
          valueName={field.name}
          value={value}
          required={field.required}
          disabled={controlsOff(field)}
          pickLabel={pickLabel}
          {...(field.placeholder === '' ? {} : { placeholder: field.placeholder })}
        />
      </FieldIslandHost>
      <HelpText field={field} />
    </div>
  )
}

/** A field the design system draws over its skeleton: a single choice, or a date. */
export function isDesignField(field: ResolvedFormField): boolean {
  if (field.inputElement === 'date') return true
  if (field.inputElement === 'user') return field.allowMultiple !== true
  return (
    field.inputElement === 'select' &&
    field.multiChoice !== true &&
    field.column?.type !== 'multi-select'
  )
}

/**
 * Whether a form draws a field through an island, and so needs the island
 * runtime: a date, a choice of one (a single-select, a status, a relationship,
 * a standalone select, a user), a set (a multi-select), rich text (the editor), or a choice question
 * of the one-question layout. A cheap read of the declared fields, before
 * anything is resolved.
 */
export function formNeedsFieldIslands(
  form: Readonly<Pick<Form, 'fields' | 'layout'>>,
  columnTypeOf: (column: string) => string | undefined
): boolean {
  // A one-question form draws its choices as the radio group island.
  const oneQuestion = form.layout === 'one-question'
  return form.fields.some((field) => {
    const f = field as {
      readonly kind?: string
      readonly inputType?: string
      readonly column?: string
      readonly hidden?: boolean
    }
    if (f.hidden === true) return false
    // A signature's well and an appointment's slot picker are islands too.
    if (f.kind === 'signature' || f.kind === 'appointment') return true
    if (f.kind === 'standalone') {
      return (
        STANDALONE_DESIGN_TYPES.has(f.inputType ?? '') || (oneQuestion && f.inputType === 'radio')
      )
    }
    if (f.column === undefined) return false
    return DESIGN_COLUMN_TYPES.has(columnTypeOf(f.column) ?? '')
  })
}

/** The standalone input types a form draws through an island (rich text: the editor). */
const STANDALONE_DESIGN_TYPES = new Set(['date', 'select', 'multi-select', 'rich-text'])

/** The column types a form draws as the Select, the chip combobox, the date picker or the editor. */
const DESIGN_COLUMN_TYPES: ReadonlySet<string> = new Set([
  'date',
  'multi-select',
  'rich-text',
  'single-select',
  'status',
  'relationship',
  'user',
])
