/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Other choice of a `radio` or `multi-select` question (`other`): one more
 * choice, drawn last whatever the options' order or conditions, with a text
 * box under it. The radio or checkbox posts `__other__` and the box posts
 * `<name>.other`; the server reads them into the typed answer. An answer no
 * option offers (a prefill, an edit, a resumed draft) is drawn back in the
 * box, Other picked.
 *
 * A multi-select with an Other choice is drawn as a group of checkboxes, since
 * a box cannot sit inside a list that opens and closes.
 */

import { OTHER_VALUE, otherBoxKey } from '@/domain/models/app/forms/form-other-choice-service'
import { FieldLabelText } from './form-answer-recall'
import {
  ariaRequired,
  controlsOff,
  describedByHelpOf,
  FIELD_LABEL_CLASS,
  FIELD_WRAPPER_CLASS,
  fieldWrapperAttributes,
} from './form-field-chrome'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import { OptionStockNote } from './form-option-stock'
import { otherAnswerOf } from './form-other-answer'
import type { ResolvedFormField } from './form-resolved-field'
import type { ReactElement } from 'react'

/**
 * The Other choice and its box, after a question's options.
 *
 * @cssPart form:choice
 */
export function OtherChoice(props: {
  readonly field: ResolvedFormField
  readonly control: 'radio' | 'checkbox'
  readonly typed: string | undefined
}): ReactElement | undefined {
  const { field, control, typed } = props
  const { other } = field
  if (other === undefined) return undefined
  const id = `field-${field.name}-other`
  return (
    <div
      className="form-radio-option form-other-choice"
      data-other-choice={field.name}
    >
      <input
        id={id}
        type={control}
        name={field.name}
        value={OTHER_VALUE}
        required={control === 'radio' && field.required}
        disabled={controlsOff(field)}
        defaultChecked={typed !== undefined}
      />
      <label htmlFor={id}>{other.label}</label>
      <input
        type="text"
        name={otherBoxKey(field.name)}
        aria-label={other.boxName}
        maxLength={other.maxLength}
        disabled={controlsOff(field)}
        defaultValue={typed}
        data-other-box={field.name}
        data-other-label={other.label}
        className="block w-full"
      />
    </div>
  )
}

/**
 * A `multi-select` question with an Other choice: one checkbox per option, then Other.
 *
 * @cssPart form:choice
 */
export function CheckboxGroupInput({
  field,
  defaultValue,
}: {
  readonly field: ResolvedFormField
  readonly defaultValue: string | undefined
}): ReactElement {
  const { chosen, typed } = otherAnswerOf(field, defaultValue)
  const legendId = `field-${field.name}-legend`
  return (
    <div
      className={`${FIELD_WRAPPER_CLASS} form-field-checkboxes`}
      role="group"
      aria-labelledby={legendId}
      {...ariaRequired(field.required)}
      {...describedByHelpOf(field)}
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
      {(field.options ?? []).map((option) => {
        const id = `field-${field.name}-${option.value}`
        const withdrawn = option.withdrawn === true
        return (
          <div
            key={option.value}
            className="form-radio-option"
            hidden={withdrawn}
          >
            <input
              id={id}
              type="checkbox"
              name={field.name}
              value={option.value}
              disabled={controlsOff(field) || withdrawn || option.soldOut === true}
              defaultChecked={
                !withdrawn && option.soldOut !== true && chosen.includes(option.value)
              }
            />
            <label htmlFor={id}>
              {option.label} <OptionStockNote note={option.stockNote} />
            </label>
          </div>
        )
      })}
      <OtherChoice
        field={field}
        control="checkbox"
        typed={typed}
      />
      <HelpText field={field} />
    </div>
  )
}
