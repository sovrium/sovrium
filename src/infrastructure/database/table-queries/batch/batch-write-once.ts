/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { signatureKeptRefusal } from '@/domain/models/app/tables/fields/field-types/media/signature-value-validation'
import { columnsAreEmpty } from '../mutation-helpers/update-helpers'
import type { ValidationError } from '@/infrastructure/database'

/** One record's update after merging: its id and every column it writes. */
export type MergedUpdate = {
  readonly id: string
  readonly fields: Readonly<Record<string, unknown>>
}

/** An update filling columns it may fill only while they are empty (a signature's). */
export type EmptyColumnsGuard = {
  readonly id: string
  readonly columns: readonly string[]
  /** The update's position in the batch, which its refusal names. */
  readonly index: number
}

/** The updates that fill a write-once column, each with the columns it fills. */
export const emptyColumnsGuards = (
  updates: readonly MergedUpdate[],
  writeOnce: readonly string[]
): readonly EmptyColumnsGuard[] =>
  updates.flatMap((update, index) => {
    const columns = writeOnce.filter((column) => Object.hasOwn(update.fields, column))
    return columns.length === 0 ? [] : [{ id: update.id, columns, index }]
  })

/**
 * `AND NOT (…)`: a row whose write-once column is already filled is left out of
 * the UPDATE, so of two writes racing to fill it the second changes nothing.
 */
export const excludeFilled = (guards: readonly EmptyColumnsGuard[]): Readonly<SQL> => {
  if (guards.length === 0) return sql``
  const filled = guards.map(
    ({ id, columns }) =>
      sql`(${sql.identifier('id')} = ${id} AND NOT (${columnsAreEmpty(columns)}))`
  )
  return sql` AND NOT (${sql.join(filled, sql.raw(' OR '))})`
}

/**
 * The refusal of a batch one of whose rows held a write-once column it would
 * fill: the row existed before the UPDATE and the UPDATE left it out.
 */
export const filledRefusal = (
  guards: readonly EmptyColumnsGuard[],
  before: readonly Readonly<Record<string, unknown>>[],
  after: readonly Readonly<Record<string, unknown>>[]
): ValidationError | undefined => {
  const existed = new Map(before.map((row) => [String(row['id']), row] as const))
  const written = new Set(after.map((row) => String(row['id'])))
  const guard = guards.find(({ id }) => existed.has(id) && !written.has(id))
  if (guard === undefined) return undefined
  const held = existed.get(guard.id)
  const [first = ''] = guard.columns
  const filled = guard.columns.find((name) => held?.[name] !== null && held?.[name] !== undefined)
  return signatureKeptRefusal(filled ?? first, guard.index)
}
