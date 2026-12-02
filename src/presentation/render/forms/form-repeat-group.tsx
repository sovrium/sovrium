/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A repeating group as the server draws it: the group named by its label,
 * one `fieldset` per row named after its place (« Attendee 2 »), each row's
 * questions posted under `<group>.<index>.<column>`, a remove button per row
 * named after it and an add button. Without JavaScript both buttons post the
 * page back to be drawn again with one row more or less and every answer kept;
 * with it the form's runtime adds and removes rows in place
 * (`form-runtime-repeat.ts`), from the row drawn once in a `template`.
 */

import { repeatAnswerName } from '@/domain/models/app/forms/form-repeat-service'
import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import {
  computeFormGroupClasses,
  computeFormHelpTextClasses,
} from '@/presentation/design/form-layout-classes'
import { FIELD_LABEL_CLASS } from './form-field-chrome'
import type { PrefillValue, ResolvedFormField, ResolvedRepeat } from './form-resolved-field'
import type { ReactElement } from 'react'

/** Draws one question of a row, given its starting value. */
export type RowQuestionRenderer = (
  field: ResolvedFormField,
  value: PrefillValue | undefined
) => ReactElement | undefined

/** The key the add and the remove buttons post a page back under. */
export const REPEAT_ADD_KEY = '$repeatAdd'
export const REPEAT_REMOVE_KEY = '$repeatRemove'

/** The placeholders the template row carries for its index and its place. */
const INDEX_SLOT = '__index__'
const NUMBER_SLOT = '__number__'

/** The buttons of a group: never below 24 pixels square. */
const BUTTON_CLASS = `${computeButtonDefaultClasses({ variant: 'outline', size: 'sm' })} min-h-6 min-w-6`

const named = (template: string, row: string): string => template.split('{row}').join(row)

/** A row answer as a control takes it: text, a number, a boolean or a list of them. */
const asPrefill = (value: unknown): PrefillValue | undefined =>
  typeof value === 'string' ||
  typeof value === 'number' ||
  typeof value === 'boolean' ||
  Array.isArray(value)
    ? (value as PrefillValue)
    : undefined

function RepeatRow({
  group,
  repeat,
  index,
  number,
  values,
  removable,
  renderQuestion,
}: {
  readonly group: string
  readonly repeat: ResolvedRepeat
  readonly index: string
  readonly number: string
  readonly values: Readonly<Record<string, unknown>>
  readonly removable: boolean
  readonly renderQuestion: RowQuestionRenderer
}): ReactElement {
  const rowName = named(repeat.rowName, number)
  return (
    <fieldset
      className="form-repeat-row flex flex-col gap-3 rounded-md border p-3"
      data-repeat-row={number}
    >
      <legend className={FIELD_LABEL_CLASS}>{rowName}</legend>
      {repeat.fields.map((question) => (
        <div key={question.name}>
          {renderQuestion(
            {
              ...question,
              name: `${group}.${index}.${question.name}`,
            },
            asPrefill(values[question.name])
          )}
        </div>
      ))}
      <button
        type="submit"
        name={REPEAT_REMOVE_KEY}
        value={`${group}.${index}`}
        formNoValidate
        className={`${BUTTON_CLASS} self-start`}
        {...buttonSlotAttributes('sm')}
        data-repeat-remove=""
        hidden={!removable}
      >
        {named(repeat.removeName, rowName)}
      </button>
    </fieldset>
  )
}

/** The add button, posting the page back without script, and the group's polite status. */
function RepeatAddButton({
  group,
  label,
  hidden,
}: {
  readonly group: string
  readonly label: string
  readonly hidden: boolean
}): ReactElement {
  return (
    <>
      <button
        type="submit"
        name={REPEAT_ADD_KEY}
        value={group}
        formNoValidate
        className={`${BUTTON_CLASS} self-start`}
        {...buttonSlotAttributes('sm')}
        data-repeat-add=""
        hidden={hidden}
      >
        {label}
      </button>
      <p
        className="sr-only"
        role="status"
        aria-live="polite"
        data-repeat-status=""
      />
    </>
  )
}

/** The words and bounds a group carries for the form's runtime. */
const groupAttributes = (
  name: string,
  label: string,
  repeat: ResolvedRepeat
): Readonly<Record<string, string>> => ({
  'data-repeat-group': name,
  'data-repeat-label': label,
  'data-repeat-min': String(repeat.minRows),
  'data-repeat-max': String(repeat.maxRows),
  'data-repeat-row-name': repeat.rowName,
  'data-repeat-remove-name': repeat.removeName,
  'data-repeat-added': repeat.addedSaid,
  'data-repeat-removed': repeat.removedSaid,
  'data-repeat-refusal': repeat.rowRefusal,
})

/** A repeating group, its rows drawn as served and one more in its template. */
export function RepeatGroup({
  field,
  renderQuestion,
}: {
  readonly field: ResolvedFormField
  readonly renderQuestion: RowQuestionRenderer
}): ReactElement | undefined {
  const { repeat } = field
  if (repeat === undefined) return undefined
  const { rows, minRows, maxRows } = repeat
  return (
    <fieldset
      className={`form-field form-repeat ${computeFormGroupClasses()}`}
      {...groupAttributes(field.name, field.label, repeat)}
      hidden={field.conditionHidden === true}
    >
      <legend className={FIELD_LABEL_CLASS}>{field.label}</legend>
      {field.helpText !== '' && <p className={computeFormHelpTextClasses()}>{field.helpText}</p>}
      <div
        className="flex flex-col gap-3"
        data-repeat-rows=""
      >
        {rows.map((values, index) => (
          <RepeatRow
            key={repeatAnswerName(field.name, index, '')}
            group={field.name}
            repeat={repeat}
            index={String(index)}
            number={String(index + 1)}
            values={values}
            removable={rows.length > minRows}
            renderQuestion={renderQuestion}
          />
        ))}
      </div>
      <template data-repeat-template="">
        <RepeatRow
          group={field.name}
          repeat={repeat}
          index={INDEX_SLOT}
          number={NUMBER_SLOT}
          values={{}}
          removable={true}
          renderQuestion={renderQuestion}
        />
      </template>
      <RepeatAddButton
        group={field.name}
        label={repeat.addLabel}
        hidden={rows.length >= maxRows}
      />
    </fieldset>
  )
}
