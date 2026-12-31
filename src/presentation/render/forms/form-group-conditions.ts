/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Form } from '@/domain/models/app/forms'
import type { VisibleWhenCondition } from '@/domain/models/app/forms/visible-when'

/** A form as its live rules are collected from. */
export type RuleForm = Readonly<Pick<Form, 'fields' | 'fieldGroups' | 'layout'>>

/** Whether a form draws its group headings: the single-page layout, the default. */
const isSinglePage = (form: RuleForm): boolean =>
  form.layout === undefined || form.layout === 'single-page'

/**
 * The live rule of each conditional group's heading, on a form that draws
 * them: its wrapper (`data-form-section=".group-<n>"`, drawn by
 * `form-flat-fields.tsx`) is shown and hidden as the rule turns, while its
 * questions turn by the same rule as fields (`fieldsUnderGroupRules`). A
 * multi-step or one-question form draws no group heading, so it has none.
 */
export const groupHeadingRules = (
  form: RuleForm
): ReadonlyArray<{
  readonly name: string
  readonly section: true
  readonly visibleWhen: VisibleWhenCondition
}> =>
  isSinglePage(form)
    ? (form.fieldGroups ?? []).flatMap(({ visibleWhen }, index) =>
        visibleWhen === undefined
          ? []
          : [{ name: `.group-${index}`, section: true as const, visibleWhen }]
      )
    : []
