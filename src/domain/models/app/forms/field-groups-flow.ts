/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure helpers for single-page `fieldGroups[]` section dividers.
 *
 * A field group renders a labeled section header above its listed fields.
 * When a group declares a `visibleWhen` rule that evaluates false, the
 * entire group (label + every field listed under it) is hidden — drawn
 * hidden, shown and hidden again live as the rule turns — AND its fields are
 * excluded from required-field validation on submit.
 *
 * Local `FormGroupShape` is declared here (rather than importing
 * `FormFieldGroup` from `app/forms`) to keep `domain-model-shared` free of
 * `domain-model-feature` imports — the same boundary discipline used by
 * `multi-step-flow.ts`.
 */

import { evaluateVisibleWhen, type ConditionValues } from './visible-when-evaluator'
import type { VisibleWhenCondition } from './visible-when'

export interface FormGroupShape {
  readonly label: string
  readonly fields: ReadonlyArray<string>
  readonly visibleWhen?: VisibleWhenCondition
}

export interface FormGroupsShape {
  readonly fieldGroups?: ReadonlyArray<FormGroupShape>
}

/**
 * `Form['fieldGroups']` is `optional`; this helper coerces to an array so
 * callers can iterate without a null-check. Returns the empty array when no
 * groups are configured.
 */
export const getDeclaredGroups = (form: Readonly<FormGroupsShape>): ReadonlyArray<FormGroupShape> =>
  form.fieldGroups ?? []

/**
 * Evaluate a group's `visibleWhen` against the supplied value record. A
 * group with no `visibleWhen` is always visible.
 */
export const isGroupVisible = (
  group: Readonly<FormGroupShape>,
  values: ConditionValues
): boolean => {
  if (group.visibleWhen === undefined) return true
  return evaluateVisibleWhen(group.visibleWhen, values)
}

/**
 * Collect every field identifier that belongs to a group whose `visibleWhen`
 * evaluates false. The submit handler uses this to drop those values from
 * the persisted record and skip their required-field validation.
 */
export const collectFieldsInHiddenGroups = (
  form: Readonly<FormGroupsShape>,
  values: ConditionValues
): ReadonlySet<string> => {
  const hidden = getDeclaredGroups(form).filter((group) => !isGroupVisible(group, values))
  return new Set<string>(hidden.flatMap((group) => Array.from(group.fields)))
}

/**
 * The form's fields, each listed under a conditional group carrying that
 * group's `visibleWhen` too (joined with its own by `and`): a field shows only
 * while its group does. This is how a page draws and runs a group's rule — a
 * multi-step page, which draws no group heading, included — with the very
 * machinery that hides a field by its own rule. `nameOf` names a field as a
 * group lists it; a field it cannot name is left as it is.
 */
export const fieldsUnderGroupRules = <F extends object>(
  form: Readonly<FormGroupsShape & { readonly fields: ReadonlyArray<F> }>,
  nameOf: (field: F) => string | undefined
): ReadonlyArray<F> => {
  const gated = getDeclaredGroups(form).filter((group) => group.visibleWhen !== undefined)
  if (gated.length === 0) return form.fields
  return form.fields.map((field) => {
    const name = nameOf(field)
    const rules = gated.flatMap((group) =>
      name !== undefined && group.fields.includes(name) && group.visibleWhen !== undefined
        ? [group.visibleWhen]
        : []
    )
    if (rules.length === 0) return field
    const own = (field as { readonly visibleWhen?: VisibleWhenCondition }).visibleWhen
    const all = own === undefined ? rules : [own, ...rules]
    const [only] = all
    return { ...field, visibleWhen: all.length === 1 && only !== undefined ? only : { and: all } }
  })
}
