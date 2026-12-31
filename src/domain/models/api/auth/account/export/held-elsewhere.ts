/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * One table of the app whose rows live in an outside database. The export
 * names it so the person knows where else her data may be; when the table's
 * source declares how her rows are found, it carries those rows too.
 */
export const accountExportHeldElsewhereSchema = Schema.Struct({
  tableSlug: Schema.String.annotate({ description: 'Slug of the table' }),
  connection: Schema.String.annotate({
    description: 'The connection the rows live behind',
  }),
  recordsWithheld: Schema.optional(
    Schema.Literal('address-not-verified').annotate({
      description:
        'Why her rows are not carried: her account has not verified its email address, so no row is matched by it. Present only for a table whose source declares how to find her rows',
    })
  ),
  records: Schema.optional(
    Schema.Array(
      Schema.Struct({
        recordId: Schema.String.annotate({ description: "The row's primary key value" }),
        fields: Schema.Record(Schema.String, Schema.Unknown).annotate({
          description: 'Field values keyed by field name',
        }),
      })
    ).annotate({
      description:
        "Her rows of the table, found by the email address its source names; absent when the source declares no way to find them, in which case the database's operator holds them",
    })
  ),
}).annotate({ identifier: 'AccountExportHeldElsewhere' })

/** The export's `heldElsewhere` section: the outside tables, in config order; empty when there are none. */
export const accountExportHeldElsewhereField = Schema.Array(
  accountExportHeldElsewhereSchema
).annotate({
  description:
    'Every table of the app whose rows live in an outside database, with her rows of the ones whose source says how to find them; empty when the app reads none',
})
