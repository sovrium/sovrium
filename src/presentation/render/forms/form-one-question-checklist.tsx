/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A set-of-choices question of the one-question layout (a `multi-select`
 * column or a standalone `multi-select`), drawn as one checkbox per option,
 * every box named after the field. Ticking a box does not move on: the reader
 * picks as many as she wants, then presses OK or Enter. The layout's runtime
 * reads every ticked box of the name, so each choice is filed.
 *
 * A required set is checked as a whole (`data-checklist-required`): one box
 * ticked satisfies it, which a `required` on each box would not.
 */

import { computeFormFieldClasses } from '@/presentation/design/form-layout-classes'
import {
  computeFormCheckboxClasses,
  computeFormCheckboxFieldClasses,
  computeFormCheckboxTextClasses,
} from '@/presentation/design/forms-default-classes'
import { FieldLabelText } from './form-answer-recall'
import { controlsOff, FIELD_LABEL_CLASS, fieldWrapperAttributes } from './form-field-chrome'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import type { ResolvedFormField } from './form-resolved-field'
import type { ReactElement } from 'react'

export function ChecklistQuestion({
  field,
  defaultValues,
}: {
  readonly field: ResolvedFormField
  /** The options ticked to start with (a prefill). */
  readonly defaultValues: readonly string[]
}): ReactElement {
  return (
    <fieldset
      className={`form-field form-field-checklist ${computeFormFieldClasses()}`}
      {...fieldWrapperAttributes(field)}
      data-checklist="true"
      {...(field.required ? { 'data-checklist-required': 'true' } : {})}
    >
      <legend className={`form-field-legend ${FIELD_LABEL_CLASS}`}>
        <FieldLabelText field={field} />
        <RequiredMark required={field.required} />
      </legend>
      <FormMediaItem media={field.media} />
      {(field.options ?? []).map((option) => {
        const optionId = `field-${field.name}-${option.value}`
        // An option its condition withdraws is served hidden, disabled and unticked.
        const withdrawn = option.withdrawn === true
        return (
          <div
            key={option.value}
            className={`form-checkbox-option ${computeFormCheckboxFieldClasses()}`}
            data-option-row=""
            hidden={withdrawn}
          >
            <input
              id={optionId}
              type="checkbox"
              name={field.name}
              value={option.value}
              disabled={controlsOff(field) || withdrawn}
              defaultChecked={!withdrawn && defaultValues.includes(option.value)}
              className={computeFormCheckboxClasses()}
            />
            <label
              htmlFor={optionId}
              className={computeFormCheckboxTextClasses()}
            >
              {option.label}
            </label>
          </div>
        )
      })}
      <HelpText field={field} />
    </fieldset>
  )
}
