/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Refuse an option condition (`options[].visibleWhen`) that can never be
 * applied, naming the form, the field and the name: one reading a field the
 * form does not have, one reading the question it belongs to (its answer is
 * what the condition would narrow), and any condition on a ranking's option (a
 * ranking orders every option it lists).
 */

import { conditionFieldNames } from './form-calculation-service'
import { fieldSubmitIdentifier } from './form-field-helpers'
import type { VisibleWhenCondition } from './visible-when'

interface OptionConditionFieldShape {
  readonly kind:
    | 'table-field'
    | 'standalone'
    | 'signature'
    | 'calculation'
    | 'section'
    | 'repeat'
    | 'appointment'
  readonly column?: string
  readonly name?: string
  readonly inputType?: string
  readonly options?: ReadonlyArray<{
    readonly value: string
    readonly visibleWhen?: VisibleWhenCondition
  }>
}

interface OptionConditionFormShape {
  readonly name: string
  readonly fields?: ReadonlyArray<OptionConditionFieldShape>
}

/** The first refusal for one field's option conditions. */
const refuseField = (
  form: OptionConditionFormShape,
  field: OptionConditionFieldShape,
  known: ReadonlySet<string>
): string | undefined => {
  const self = fieldSubmitIdentifier(field)
  const where = `forms '${form.name}' field '${self ?? field.kind}'`
  const conditioned = (field.options ?? []).filter((option) => option.visibleWhen !== undefined)
  if (conditioned.length === 0) return undefined
  if (field.inputType === 'ranking') {
    return `${where}: a ranking orders every option it lists, so its options take no visibleWhen`
  }
  return conditioned.reduce<string | undefined>((acc, option) => {
    if (acc !== undefined || option.visibleWhen === undefined) return acc
    const read = conditionFieldNames(option.visibleWhen)
    const at = `${where} option '${option.value}'`
    if (self !== undefined && read.includes(self)) {
      return `${at}: visibleWhen reads '${self}', the question itself`
    }
    const unknown = read.find((name) => !known.has(name))
    return unknown === undefined
      ? undefined
      : `${at}: visibleWhen reads '${unknown}', which is not a field of this form`
  }, undefined)
}

/** The first option-condition refusal across the forms, if any. */
export const validateFormOptionConditions = (
  forms: ReadonlyArray<OptionConditionFormShape>
): string | undefined =>
  forms.reduce<string | undefined>((acc, form) => {
    if (acc !== undefined) return acc
    const fields = form.fields ?? []
    const known = new Set(fields.flatMap((field) => fieldSubmitIdentifier(field) ?? []))
    return fields.reduce<string | undefined>(
      (found, field) => found ?? refuseField(form, field, known),
      undefined
    )
  }, undefined)
