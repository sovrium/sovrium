/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which of a table's fields are searchable as free text — the single definition
 * shared by the two sides of the command-palette search.
 *
 * It has to be one definition because the two sides must agree EXACTLY: the
 * application layer builds the `LIKE` predicate over these columns
 * (`use-cases/search/command-search.ts`), while the infrastructure layer builds the
 * full-text index over them at schema-reconciliation time
 * (`database/schema/command-search-fts.ts`). A column present in one list and
 * absent from the other is invisible to the hybrid `FTS ∩ LIKE` search: the
 * candidate gate never nominates the row, so the `LIKE` that would have matched
 * it is never asked. Two copies of this set drift silently and fail closed.
 */

import { declaresWriteOnly } from './write-only-field-service'

/** Field types whose physical columns are searchable as text. */
export const TEXT_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'rich-text',
  'email',
  'url',
])

/** Minimal shape this module needs of a field — name plus type. */
interface NamedTypedField {
  readonly name: string
  readonly type: string
}

/**
 * The text column names of a table that are searchable as text, in declaration
 * order. Declaration order is load-bearing downstream: the palette's `__label`
 * expression is `COALESCE(<these columns>)`, so reordering them changes which
 * column a result is labelled from.
 */
export const searchableTextColumns = (
  fields: readonly NamedTypedField[] | undefined
): readonly string[] =>
  (fields ?? [])
    // A write-only value is searched by no one: a match would answer a guess.
    .filter((field) => TEXT_FIELD_TYPES.has(field.type) && !declaresWriteOnly(field))
    .map((field) => field.name)
