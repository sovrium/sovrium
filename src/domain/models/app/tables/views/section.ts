/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The section a view is listed under in the Views switcher.
 *
 * Views naming the same section are listed together under its name, in the
 * order the sections first appear among the table's views; a view naming none
 * is listed before every section. A section is a heading only: it restricts
 * nothing, and a reader sees the name of a section only when she may open at
 * least one of its views.
 */
export const ViewSectionSchema = Schema.String.pipe(
  Schema.annotate({
    title: 'View Section',
    description:
      'The heading this view is listed under in the Views switcher, beside the other views naming the same section. A heading only: it restricts nothing.',
    examples: ['Sales', 'Follow-up'],
  }),
  Schema.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(60),
    Schema.isPattern(/\S/, { message: 'a view section names at least one visible character' })
  )
)

export type ViewSection = Schema.Schema.Type<typeof ViewSectionSchema>
