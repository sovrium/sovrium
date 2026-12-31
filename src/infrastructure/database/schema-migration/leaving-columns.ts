/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Why a live column has no place in the table its config declares.
 *
 * The columns a migration drops, or a rebuild does not copy, are not all alike:
 * one an edit takes away is refused while a record fills it, one the engine
 * works out again loses nothing, and one no edit names is nobody's to refuse a
 * start over. `column-change-plan.ts` decides from the reason given here, and
 * `column-change-refusals.ts` words it.
 */

import { isPhysicalColumnField } from '../sql/sql-field-predicates'
import type { Fields } from '@/domain/models/app/tables/fields'

type Field = Fields[number]

/** Why one live column leaves. */
export type LeavingReason =
  /** The edit takes its field out of the config. */
  | { readonly kind: 'removed' }
  /**
   * The edit puts another field in its place, under the same name or, with the
   * same id, under another: one is worked out and the other stored, so no value
   * passes from the one to the other. `by` is the name of the new field.
   */
  | { readonly kind: 'replaced'; readonly nowWorkedOut: boolean; readonly by: string }
  /** Its field is renamed in the edit that renames its table: the rename is not seen. */
  | { readonly kind: 'renamed-with-table'; readonly to: string }
  /** Its field is still worked out, by the table's view: nothing is lost. */
  | { readonly kind: 'recomputed' }
  /**
   * It stood in the table under a field that has no column, or under none, and
   * holds what no field stores. `takenOver`: the edit gives its name to a
   * worked-out field with a column of its own, which would write over it.
   */
  | { readonly kind: 'left-behind'; readonly takenOver?: true }
  /** No field claims it, in this config or in the last one. */
  | { readonly kind: 'unclaimed' }

/** What the reasons are read from. */
export interface LeavingContext {
  /** The fields the config declares. */
  readonly now: readonly Field[]
  /**
   * The fields the last migration recorded, each renamed one under its NEW
   * name; `undefined` when it recorded no such table.
   */
  readonly before: readonly Field[] | undefined
  /** The table itself is renamed by this edit. */
  readonly tableRenamed: boolean
  /** The columns the engine kept for the last definition and keeps no more: an edit's doing too. */
  readonly engineColumnsLeft?: readonly string[]
}

/** Fields whose value is worked out from others, whether or not a column stores it. */
const WORKED_OUT_TYPES: ReadonlySet<string> = new Set(['formula', 'lookup', 'rollup', 'count'])

export const isWorkedOut = (field: Field): boolean => WORKED_OUT_TYPES.has(field.type)

/** The field of `fields` with the id of `field`. */
export const sameId = (fields: readonly Field[], field: Field): Field | undefined =>
  field.id === undefined
    ? undefined
    : fields.find((candidate) => String(candidate.id) === String(field.id))

/** The reason of a column that is not the one of the field `field`, which has its name. */
const reasonBesideItsField = (
  field: Field,
  { now, before }: LeavingContext
): LeavingReason | undefined => {
  if (!isWorkedOut(field)) return undefined
  if (!isPhysicalColumnField(field, now)) return { kind: 'left-behind' }
  // With no definition recorded, every column looks like one no field had.
  return before === undefined ? undefined : { kind: 'left-behind', takenOver: true }
}

/** The reason of a column whose name a field still has. */
const reasonUnderItsName = (
  field: Field,
  was: Field | undefined,
  context: LeavingContext
): LeavingReason | undefined => {
  const { now, before } = context
  if (was === undefined || before === undefined || !isPhysicalColumnField(was, before))
    return reasonBesideItsField(field, context)
  if (isWorkedOut(field) !== isWorkedOut(was))
    return { kind: 'replaced', nowWorkedOut: isWorkedOut(field), by: field.name }
  return isWorkedOut(field) && !isPhysicalColumnField(field, now)
    ? { kind: 'recomputed' }
    : undefined
}

/** The reason of a column no field of the config is named after. */
const reasonWithoutField = (
  column: string,
  was: Field | undefined,
  context: LeavingContext
): LeavingReason => {
  const { now, before, tableRenamed } = context
  if (before === undefined) return { kind: 'removed' }
  if (was === undefined)
    return context.engineColumnsLeft?.includes(column) ? { kind: 'removed' } : { kind: 'unclaimed' }
  const successor = sameId(now, was)
  if (successor === undefined || before.some((field) => field.name === successor.name))
    return { kind: 'removed' }
  if (isWorkedOut(successor) !== isWorkedOut(was))
    return { kind: 'replaced', nowWorkedOut: isWorkedOut(successor), by: successor.name }
  return tableRenamed && isPhysicalColumnField(successor, now)
    ? { kind: 'renamed-with-table', to: successor.name }
    : { kind: 'removed' }
}

/**
 * Why `column` leaves the table, or `undefined` when the field of its name
 * keeps it. A `left-behind` column leaves only with a rebuild, or with the edit
 * that takes its name over: nothing else touches it.
 */
export const leavingReasonOf = (
  column: string,
  context: LeavingContext
): LeavingReason | undefined => {
  const field = context.now.find((candidate) => candidate.name === column)
  const was = context.before?.find((candidate) => candidate.name === column)
  return field === undefined
    ? reasonWithoutField(column, was, context)
    : reasonUnderItsName(field, was, context)
}
