/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/** The fewest and the most years a record may have to be kept. */
const MIN_KEEP_YEARS = 1
const MAX_KEEP_YEARS = 100

/**
 * How long the law asks for the records of this table (`tables[].legalKeep`),
 * after the account that filed them, or the organisation they belong to, is erased.
 *
 * Erasing an account deletes the records it filed. Those of a table stating a
 * legal keep stay until their date, with their files, without the person's name.
 *
 * Erasing an organisation deletes every record it holds for good. The records
 * of a table stating a legal keep stay until their date, readable by staff
 * alone, and are then deleted like the rest. Nothing else changes: until an
 * erasure, the table's permissions say who may delete a record.
 *
 * Which field it may name, and what it may not stand beside, is judged with the
 * other rules (`legal-keep-validation.ts`, `app-organization-table-validation.ts`).
 *
 * @example
 * ```typescript
 * // An invoice is kept ten years from the day it was issued.
 * { name: 'invoices', fields: [...], legalKeep: { years: 10, field: 'issued_on' } }
 * ```
 */
export const TableLegalKeepSchema = Schema.Struct({
  years: Schema.Finite.pipe(
    Schema.annotate({
      description:
        'How many years a record is kept, a whole number from 1 to 100. From the first day after them, in the operator timezone, a record left by an erased organisation is deleted for good, and one filed by a person goes with her account when it is erased.',
    }),
    Schema.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: MIN_KEEP_YEARS, maximum: MAX_KEEP_YEARS })
    )
  ),
  field: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "The field the years are counted from: a `date`, `datetime`, `created-at` or `updated-at` field of this table, or the table's own `created_at` or `updated_at`. A record whose field is empty is counted from the day the organisation was closed, or the account erased.",
        defaultNote: 'the day the organisation was closed, or the account erased',
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'TableLegalKeep',
    title: 'Legal Keep',
    description:
      'How long the law asks for the records of this table, for example invoices. Until then, a record stays with its files when the account that filed it is erased, without the name of the person. It also outlives the organisation it belongs to, for staff alone, and is then deleted for good. Every other record goes at once with its account or organisation. Refused in an app with no `auth`, and on a table every organisation shares.',
    examples: [{ years: 10, field: 'issued_on' }, { years: 5 }],
  })
)

/** @public */
export type TableLegalKeep = Schema.Schema.Type<typeof TableLegalKeepSchema>
