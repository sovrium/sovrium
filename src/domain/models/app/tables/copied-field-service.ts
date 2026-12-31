/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The field a `lookup` copies, followed to its end.
 *
 * A lookup through a link to ONE record holds the related field's own value, so
 * it is read as that field: a day token compared with a looked-up date and time
 * starts at the instance's midnight, and a grid draws it as a date and time. A
 * lookup of a lookup is followed too, however many links away. A lookup through
 * a link to many records joins their values as text, and copies no field.
 */

interface FieldLike {
  readonly name: string
  readonly type?: string
}

interface TableLike {
  readonly name: string
  readonly fields: readonly FieldLike[]
}

/** What a `lookup` or a `relationship` declares beyond its name and type. */
interface LinkKeys {
  readonly relationshipField?: unknown
  readonly relatedField?: unknown
  readonly relatedTable?: unknown
  readonly relationType?: unknown
}

/** A chain of lookups deeper than any real config is not followed. */
const DEEPEST_CHAIN = 8

/** The table a relationship links to ONE record of, when `link` is one. */
const toOneTableOf = (
  link: FieldLike | undefined,
  tables: readonly TableLike[] | undefined
): TableLike | undefined => {
  if (link?.type !== 'relationship') return undefined
  const { relationType, relatedTable } = link as LinkKeys
  if (relationType === 'many-to-many' || relationType === 'one-to-many') return undefined
  return tables?.find((table) => table.name === relatedTable)
}

const followed = (
  field: FieldLike,
  fields: readonly FieldLike[],
  tables: readonly TableLike[] | undefined,
  depth: number
): FieldLike => {
  if (field.type !== 'lookup' || depth >= DEEPEST_CHAIN) return field
  const { relationshipField, relatedField } = field as LinkKeys
  const link = fields.find((candidate) => candidate.name === relationshipField)
  const related = toOneTableOf(link, tables)
  const source = related?.fields.find((candidate) => candidate.name === relatedField)
  return related === undefined || source === undefined
    ? field
    : followed(source, related.fields, tables, depth + 1)
}

/**
 * The field whose value `field` holds: the related field a lookup through a
 * link to one record copies, else `field` itself. `fields` are those of the
 * table declaring it, `tables` the app's; with no `tables` nothing is followed.
 */
export const copiedFieldOf = <F extends FieldLike>(
  field: F,
  fields: readonly F[],
  tables: readonly { readonly name: string; readonly fields: readonly F[] }[] | undefined
): F => followed(field, fields, tables, 0) as F
