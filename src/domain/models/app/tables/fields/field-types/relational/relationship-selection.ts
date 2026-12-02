/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ViewFiltersSchema } from '../../../views/filters'

/**
 * `selection` limits the records a `relationship` field offers and accepts:
 * the records a view of the related table lists, those meeting a filter, or
 * both. A filter's `value` may read the record being written as
 * `$record.<field>`.
 *
 * Both keys are optional here. That at least one is present, that the view
 * belongs to the related table, that every field named exists, that the link
 * is one this table stores, and that every named field is readable by every
 * role that may write the link, all need the other tables and the
 * permissions, so they are app-level rules, not this schema's.
 */
export const RelationshipSelectionSchema = Schema.Struct({
  view: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Id of a view of the related table: the link offers and accepts only the records that view lists the person picking, in its order.',
      }),
      Schema.check(Schema.isNonEmpty({ message: 'selection.view must name a view' }))
    )
  ),
  filter: Schema.optional(
    ViewFiltersSchema.annotate({
      description:
        'A condition, or an and / or group of conditions, over fields of the related table: the link offers and accepts only the records meeting it. A value may be a literal, $currentUser, or $record.<field> to compare with a field of the record being written.',
    })
  ),
}).annotate({
  description:
    "Limits the records this link offers in a picker and accepts on a write a person makes, to those a view of the related table lists, those meeting a filter, or both. A link the record already holds is kept when its target no longer qualifies. Writes the app makes itself are not limited: an automation step, an AI agent's own declared actions, a seed and a command-line import.",
})

/** @public */
export type RelationshipSelection = Schema.Schema.Type<typeof RelationshipSelectionSchema>
