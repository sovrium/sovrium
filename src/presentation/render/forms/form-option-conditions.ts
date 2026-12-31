/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Options offered on a condition (an option's `visibleWhen`), as the page is
 * served and as its runtime keeps them: each option whose condition does not
 * hold on the values the page is served with is marked withdrawn (a radio's or
 * a checkbox's row is served hidden and disabled, a Select or a set leaves it
 * out of its list), and the field's wrapper carries the values withdrawn
 * (`data-options-withdrawn`), which the runtime rewrites as the answers change
 * and the design system's controls read. The rules the runtime evaluates are
 * the conditioned options alone, with the field's label for the polite status
 * a withdrawn choice is announced with.
 */

import { fieldSubmitIdentifier } from '@/domain/models/app/forms/form-field-helpers'
import {
  evaluateVisibleWhen,
  type ConditionValues,
} from '@/domain/models/app/forms/visible-when-evaluator'
import type { ResolvedFormField } from './form-resolved-field'
import type { Form } from '@/domain/models/app/forms'
import type { VisibleWhenCondition } from '@/domain/models/app/forms/visible-when'

/** An option as the config writes it: its value and, maybe, the condition offering it. */
interface ConditionedOption {
  readonly value: string
  readonly visibleWhen?: VisibleWhenCondition
}

/** The conditioned options of a field as the config writes them; none for a field without. */
const conditionedOptionsOf = (field: object): readonly ConditionedOption[] => {
  const { options } = field as { readonly options?: unknown }
  if (!Array.isArray(options)) return []
  return (options as readonly ConditionedOption[]).filter(
    (option) => option.visibleWhen !== undefined
  )
}

/** The resolved field with each conditioned option marked withdrawn or offered on `values`. */
export function withOptionConditions(
  field: object,
  resolved: ResolvedFormField,
  values: ConditionValues
): ResolvedFormField {
  const conditioned = conditionedOptionsOf(field)
  if (conditioned.length === 0 || resolved.options === undefined) return resolved
  const withdrawn = new Set(
    conditioned.flatMap((option) =>
      option.visibleWhen === undefined || evaluateVisibleWhen(option.visibleWhen, values)
        ? []
        : [option.value]
    )
  )
  return {
    ...resolved,
    optionsWithdrawn: [...withdrawn],
    options: resolved.options.map((option) =>
      withdrawn.has(option.value) ? { ...option, withdrawn: true } : option
    ),
  }
}

/** One field's option rules, as the inline runtime reads them. */
export interface FormRuntimeOptionRule {
  readonly name: string
  readonly label: string
  readonly options: ReadonlyArray<{ readonly value: string; readonly when: VisibleWhenCondition }>
}

/** The option rules of the fields drawn, by their submitted names; none when no option has a condition. */
export function runtimeOptionRules(
  fields: ReadonlyArray<ResolvedFormField>,
  form: Readonly<Pick<Form, 'fields'>>
): ReadonlyArray<FormRuntimeOptionRule> | undefined {
  const rules = form.fields.flatMap((field) => {
    const name = fieldSubmitIdentifier(field)
    if (name === undefined) return []
    const options = conditionedOptionsOf(field).flatMap((option) =>
      option.visibleWhen === undefined ? [] : [{ value: option.value, when: option.visibleWhen }]
    )
    const drawn = fields.find((candidate) => candidate.name === name)
    if (options.length === 0 || drawn === undefined) return []
    return [{ name, label: drawn.label, options }]
  })
  return rules.length === 0 ? undefined : rules
}
