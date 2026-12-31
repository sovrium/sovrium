/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The field a worked out field reads as: what it GIVES, whatever computes it.
 *
 * A condition compares a value, so it needs the value's type, not the field's:
 * a formula whose `resultType` is a date holds a day, a rollup counting or
 * adding holds a number, the greatest of the linked dates is a date, and a
 * lookup holds what the field it copies holds ({@link copiedFieldOf}).
 * A condition written on `type` alone would compare a day with a text.
 */

import { copiedFieldOf } from './copied-field-service'

interface FieldLike {
  readonly name: string
  readonly type?: string
}

interface TableLike<F> {
  readonly name: string
  readonly fields: readonly F[]
}

/** What a formula, a rollup and a link declare beyond their name and type. */
interface ComputedKeys {
  readonly resultType?: unknown
  readonly aggregation?: unknown
  readonly relationshipField?: unknown
  readonly relatedField?: unknown
  readonly relatedTable?: unknown
}

/** A rollup of a rollup deeper than any real config is not followed. */
const DEEPEST = 8

/** The field type each `resultType` of a formula reads as. */
const RESULT_TYPES: Readonly<Record<string, string>> = {
  number: 'decimal',
  numeric: 'decimal',
  decimal: 'decimal',
  integer: 'decimal',
  int: 'decimal',
  currency: 'decimal',
  percentage: 'decimal',
  boolean: 'checkbox',
  bool: 'checkbox',
  date: 'date',
  datetime: 'datetime',
  timestamp: 'datetime',
}

const TEXT = 'single-line-text'

/** The field type a formula's `resultType` reads as; a formula that declares none is a text. */
export const formulaGivenType = (resultType: unknown): string =>
  RESULT_TYPES[typeof resultType === 'string' ? resultType.toLowerCase() : ''] ?? TEXT

const given = <F extends FieldLike>(
  field: F,
  fields: readonly F[],
  tables: readonly TableLike<F>[] | undefined,
  depth: number
): F => {
  const source = copiedFieldOf(field, fields, tables)
  const as = (type: string): F => ({ ...source, type })
  if (source.type === 'formula') return as(formulaGivenType((source as ComputedKeys).resultType))
  if (source.type === 'count') return as('decimal')
  if (source.type === 'lookup') return as(TEXT)
  return source.type === 'rollup'
    ? // A lookup may copy a rollup of another table: its link is declared there.
      (rolledUp(
        source,
        tables?.find((table) => table.fields.includes(source))?.fields ?? fields,
        tables,
        depth
      ) ?? as(TEXT))
    : source
}

/** The fields of the table the link called `name` leads to; none when it leads nowhere. */
const tableLinkedBy = <F extends FieldLike>(
  name: unknown,
  fields: readonly F[],
  tables: readonly TableLike<F>[] | undefined
): readonly F[] => {
  const { relatedTable } = (fields.find((field) => field.name === name) ?? {}) as ComputedKeys
  return tables?.find((table) => table.name === relatedTable)?.fields ?? []
}

/** The field a rollup reads as: a number, the extreme's own field, or `undefined` for a text. */
const rolledUp = <F extends FieldLike>(
  rollup: F,
  fields: readonly F[],
  tables: readonly TableLike<F>[] | undefined,
  depth: number
): F | undefined => {
  const { aggregation, relationshipField, relatedField } = rollup as ComputedKeys
  const computes = typeof aggregation === 'string' ? aggregation.toUpperCase() : ''
  if (computes === '' || computes === 'ARRAYUNIQUE') return undefined
  if (computes !== 'MIN' && computes !== 'MAX') return { ...rollup, type: 'decimal' }
  const related = tableLinkedBy(relationshipField, fields, tables)
  const source = related.find((candidate) => candidate.name === relatedField)
  return source === undefined || depth >= DEEPEST
    ? undefined
    : given(source, related, tables, depth + 1)
}

/**
 * The field whose value `field` gives: a worked out field as the plain field
 * its value reads as, any other field itself. `fields` are those of the table
 * declaring it, `tables` the app's.
 */
export const givenFieldOf = <F extends FieldLike>(
  field: F,
  fields: readonly F[],
  tables: readonly TableLike<F>[] | undefined
): F => given(field, fields, tables, 0)
