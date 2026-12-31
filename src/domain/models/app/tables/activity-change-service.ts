/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a record write's activity entry holds, and how a record's earlier
 * version is rebuilt from those entries. Pure.
 *
 * An update's entry holds, on each side, only the fields whose stored value
 * changed ({@link changedFieldsOf}). The stamps the engine writes on every
 * write (the created, updated and deleted times and authors, whatever the
 * field is named) and the record key are never compared nor kept: the entry's
 * own time, actor and record id say the same. A creation, a deletion, a
 * restore from the trash and a permanent deletion copy no value at all.
 *
 * A version is therefore rebuilt backwards, from the record as it stands
 * (`versionValuesBefore`, in `record-version-service.ts`).
 */

import { SYSTEM_STAMPED_FIELD_TYPES } from './fields/field-types/catalog'
import { sameStoredValue } from './record-version-service'

type Row = Readonly<Record<string, unknown>>

/** The columns every record carries that no entry compares: the key and the engine's default stamps. */
const ALWAYS_IGNORED_COLUMNS = [
  'id',
  'created_at',
  'updated_at',
  'deleted_at',
  'created_by',
  'updated_by',
  'deleted_by',
] as const

/**
 * The columns of a table an activity entry never compares nor keeps: the
 * record key, the default stamps, and every field of a stamped type whatever
 * its name.
 */
export const unloggedColumnsOf = (
  fields: ReadonlyArray<{ readonly name: string; readonly type: string }> | undefined
): ReadonlySet<string> =>
  new Set([
    ...ALWAYS_IGNORED_COLUMNS,
    ...(fields ?? [])
      .filter((field) => SYSTEM_STAMPED_FIELD_TYPES.has(field.type))
      .map((field) => field.name),
  ])

/** An update's change, holding only the fields whose stored value differs. */
export interface ChangedFields {
  readonly before: Row
  readonly after: Row
}

/**
 * The fields whose stored value differs between `before` and `after`, on each
 * side, the `unlogged` columns left out. Values are compared as stored
 * ({@link sameStoredValue}): a decimal read back as text equals its number, a
 * date is compared by its instant. A field one side lacks reads as `null`.
 */
export const changedFieldsOf = (
  before: Row,
  after: Row,
  unlogged: ReadonlySet<string> = unloggedColumnsOf(undefined)
): ChangedFields => {
  // eslint-disable-next-line unicorn/no-null -- a stored entry is JSON: `null` keeps the key a side lacked, `undefined` would drop it
  const valueOf = (row: Row, name: string): unknown => row[name] ?? null
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (name) => !unlogged.has(name) && !sameStoredValue(valueOf(before, name), valueOf(after, name))
  )
  return {
    before: Object.fromEntries(names.map((name) => [name, valueOf(before, name)])),
    after: Object.fromEntries(names.map((name) => [name, valueOf(after, name)])),
  }
}

/** Whether a change holds no field. */
export const isEmptyChange = (change: ChangedFields): boolean =>
  Object.keys(change.before).length === 0 && Object.keys(change.after).length === 0

/** Where a table the seeder writes carries its silence. Never part of a serialised config. */
const SILENCED: unique symbol = Symbol.for('sovrium.activityLogSilenced')

type Silenceable = { readonly [SILENCED]?: true }

/**
 * The app with every table's record writes kept out of the activity log, for
 * the one writer that is no business event: the seeder (an operator loading
 * data). The mark is carried under a symbol, so no config can set it and a
 * serialised copy of the app drops it: a copy is logged, never silenced.
 */
export const withActivityLogSilenced = <
  A extends { readonly tables?: ReadonlyArray<object> | undefined },
>(
  app: A
): A => ({
  ...app,
  tables: app.tables?.map((table) => ({ ...table, [SILENCED]: true as const })),
})

/** Whether a table's record writes are kept out of the activity log ({@link withActivityLogSilenced}). */
export const isActivityLogSilenced = (table: object): boolean =>
  (table as Silenceable)[SILENCED] === true
