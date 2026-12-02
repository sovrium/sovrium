/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which field of the other table is a many-to-many field's reciprocal: the
 * field that writes the same pairs from the other side. Read by the record
 * writes (which mirror every link there) and by the load rule of a link's
 * `selection` (which a link written from the other side would bypass), so both
 * pair the two fields the same way.
 */

import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { App } from '@/domain/models/app'

type SchemaTable = NonNullable<App['tables']>[number]

type SchemaField = {
  readonly name?: unknown
  readonly type?: unknown
  readonly relationType?: unknown
  readonly relatedTable?: unknown
  readonly reciprocalField?: unknown
}

/** A many-to-many relationship field, as the pairing reads it. */
export type ManyToManyField = {
  readonly name: string
  readonly type: 'relationship'
  readonly relationType: 'many-to-many'
  readonly relatedTable: string
  readonly reciprocalField?: unknown
}

/** Whether a declared field is a many-to-many relationship. */
export const isManyToManyField = (field: SchemaField): field is ManyToManyField =>
  field.type === 'relationship' &&
  field.relationType === 'many-to-many' &&
  typeof field.relatedTable === 'string' &&
  typeof field.name === 'string'

/** The many-to-many fields of `table` that point at `relatedTable`. */
const manyToManyTo = (table: SchemaTable, relatedTable: string): readonly ManyToManyField[] =>
  (table.fields as readonly SchemaField[])
    .filter(isManyToManyField)
    .filter((field) => field.relatedTable === relatedTable)

/** The `reciprocalField` a field names, or `undefined`. */
const namedReciprocal = (field: ManyToManyField): string | undefined =>
  typeof field.reciprocalField === 'string' && field.reciprocalField !== ''
    ? field.reciprocalField
    : undefined

/**
 * The field of the related table that is `field`'s reciprocal: the one either
 * side names by `reciprocalField`, else — when neither side names one — the
 * only many-to-many in each direction between the two tables. Anything else
 * pairs nothing: a guess would show one field's links under another. A table
 * linked to itself keeps its links in its own link table, read through the
 * same field: there is no mirror.
 */
export const reciprocalFieldOf = (
  tables: App['tables'],
  source: SchemaTable,
  field: ManyToManyField
): ManyToManyField | undefined => {
  if (field.relatedTable === source.name) return undefined
  const target = findTableByName(tables, field.relatedTable)
  if (!target) return undefined
  const candidates = manyToManyTo(target, source.name)
  const named = namedReciprocal(field)
  if (named !== undefined) return candidates.find((candidate) => candidate.name === named)
  const naming = candidates.find((candidate) => namedReciprocal(candidate) === field.name)
  if (naming !== undefined) return naming
  const [only] = candidates
  return candidates.length === 1 &&
    only !== undefined &&
    namedReciprocal(only) === undefined &&
    manyToManyTo(source, field.relatedTable).length === 1
    ? only
    : undefined
}
