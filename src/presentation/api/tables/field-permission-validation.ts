/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  percentileFieldsOf,
  type PercentileFields,
} from '@/domain/models/app/tables/aggregate-percentile-service'
import {
  valueCountFieldsOf,
  type ValueCountFields,
} from '@/domain/models/app/tables/aggregate-value-count-service'
import {
  maskedFieldNamesFor,
  isFieldReadableByCaller,
  isSystemField,
} from '@/domain/models/app/tables/field-read-filter-service'
import { minMaxKindOf } from '@/domain/models/app/tables/min-max-order-service'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { dayFieldCountRefusal, dayWindowFields, dayWindowRefusal } from './day-window-validation'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

type AggregateParams = PercentileFields &
  ValueCountFields & {
    readonly count?: boolean
    readonly sum?: readonly string[]
    readonly avg?: readonly string[]
    readonly min?: readonly string[]
    readonly max?: readonly string[]
  }

/**
 * The three shapes a filter node can take, read structurally rather than by
 * type. The walker below is handed raw `JSON.parse` output from `?filter=` as
 * well as the typed `FilterStructure` the other entry points build, so it
 * narrows on the properties it finds instead of trusting a declared type.
 */
type UnknownFilterNode = {
  readonly field?: unknown
  readonly and?: unknown
  readonly or?: unknown
}

/**
 * Everything a field-read check needs. `app` + `tableName` (rather than a
 * pre-resolved table) is deliberate: the canonical predicate needs the whole
 * app to resolve admin-equivalence and the table's `permissions.fields`, and a
 * narrowed `{ fields }` shape structurally cannot carry either.
 */
type FieldAccessContext = {
  readonly app: App
  readonly tableName: string
  readonly userRole: string
  /** The caller's groups: a field read grant may name a group. */
  readonly userGroups: readonly string[]
  readonly c: Context
  /**
   * A field the reader's grants show her on every row she may read, though her
   * own role does not (`fieldReadOnEveryAdmittedRow`): a figure may run over it.
   */
  readonly grantedField?: (field: string) => boolean
}

/**
 * May the caller read `field`? The records response's own predicate, groups
 * included — a field the response returns must stay queryable, and one it
 * strips must not.
 */
const canRead = (access: Omit<FieldAccessContext, 'c'>, field: string): boolean =>
  isFieldReadableByCaller(
    access.app,
    access.tableName,
    { role: access.userRole, groups: access.userGroups },
    field
  )

/**
 * S1 anti-enumeration: hide the field-permission boundary by returning 404
 * rather than a 403 that would confirm the field exists.
 */
function fieldPermissionDenied(c: Context) {
  return notFound(c)
}

/**
 * Whether `field` is a column a filter may name: a field the table declares, or
 * a system column. A name the table does not have is refused with the same 404
 * as a field the caller may not read, so the two cannot be told apart — and
 * before it reaches SQL, where PostgreSQL failed the query and SQLite matched
 * nothing.
 */
const isFilterableField = (app: App, tableName: string, field: string): boolean =>
  isSystemField(field) ||
  (app.tables?.find((table) => table.name === tableName)?.fields ?? []).some(
    (declared) => declared.name === field
  )

/**
 * The first field in `node` this role may not read, or `undefined` when every
 * referenced field is readable.
 *
 * `FilterNode` is RECURSIVE (`row-level-read-helpers.ts`) and the SQL builder
 * walks the whole tree, so this check has to as well. A flat-leaf-only version
 * is escaped by one level of nesting: `{and:[{or:[{field:'salary',…}]}]}` has no
 * `field` at the top, an undeclared field permission is OPEN, and the identical
 * predicate that answers 404 flat answers 200 wrapped.
 *
 * `unknown` rather than `FilterStructure` on purpose — the `?filter=` entry
 * point is a bare `JSON.parse`, so the declared type is a claim about this
 * value, not a fact about it.
 */
function findForbiddenFilterField(
  access: Omit<FieldAccessContext, 'c'>,
  node: unknown
): string | undefined {
  if (Array.isArray(node)) {
    return (node as readonly unknown[])
      .map((child) => findForbiddenFilterField(access, child))
      .find((forbidden) => forbidden !== undefined)
  }
  if (typeof node !== 'object' || node === null) return undefined

  const { field, and, or } = node as UnknownFilterNode
  return (
    forbiddenOwnField(access, node, field) ??
    findForbiddenFilterField(access, and) ??
    findForbiddenFilterField(access, or)
  )
}

/**
 * The field a node names itself, when the caller may not filter on it. Every
 * node is judged on its own field AND walked into its groups: the SQL builder
 * reads a node carrying no operator as a group, whatever else it holds, so the
 * walk never stops at a node because it names a field. A `field` that is not
 * a string names no column a caller may read.
 */
function forbiddenOwnField(
  access: Omit<FieldAccessContext, 'c'>,
  node: object,
  field: unknown
): string | undefined {
  if (!('field' in node)) return undefined
  if (typeof field !== 'string') return String(field)
  return isFilterableField(access.app, access.tableName, field) && canRead(access, field)
    ? undefined
    : field
}

/**
 * Validate a CALLER-SUPPLIED filter — ensure the role may read every field it
 * references. 404 rather than 403 per S1: a field the caller cannot read must
 * be indistinguishable from one that does not exist.
 *
 * ⚠️ Hand this the RAW request filter, never the merged one. `buildListFilter`
 * AND-merges the row-level READ PREDICATE — a clause the SERVER wrote to
 * constrain this caller — onto the caller's filter. Validating that tree checks
 * the server's own scoping column against the scoped caller's read permission,
 * which inverts the guarantee: partitioning a table by tenant and hiding the
 * tenant column then EMPTIES the table instead of scoping it, on a plain list
 * with no filter in the request at all. The `?q=` search group is likewise
 * server-derived (`buildSearchFilter` only ever names readable columns).
 */
export function validateFilterParam(filter: unknown, access: FieldAccessContext) {
  if (!filter) return undefined
  if (findForbiddenFilterField(access, filter) === undefined) return undefined
  const { c } = access
  return fieldPermissionDenied(c)
}

/**
 * Validate groupBy parameter - ensure the field exists and the user has permission to read it.
 *
 * Mirrors validateAggregateParam: without this check a user could enumerate distinct values of
 * a hidden field via `?groupBy=hiddenField`. This is the same class of bypass PR #264 fixed for
 * the filter parameter (`?filter=field:value`).
 *
 * `groupBy` may name several NESTED levels as a comma-separated list
 * (`region,stage,owner`). Every one of them is a field the reader might not be
 * allowed to read, and every one of them reaches the reader as a group header,
 * so each level is checked. Checking only the first would leave the enumeration
 * bypass open one level down — `?groupBy=region,salary` would answer with a
 * header per distinct salary.
 */
export function validateGroupByParam(groupBy: string | undefined, access: FieldAccessContext) {
  const { app, tableName, c } = access
  const tooManyDayFields = dayFieldCountRefusal(c)
  if (tooManyDayFields) return tooManyDayFields

  // The fields a day window places records by reach her as each day's count, as a level would.
  const fieldNames = [...(groupBy ?? '').split(','), ...dayWindowFields(c)]
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
  if (fieldNames.length === 0) return dayWindowRefusal(c, app, tableName)

  const table = app.tables?.find((t) => t.name === tableName)

  // A level the table does not have and a level the caller may not read get
  // the same 404, so the two cannot be told apart. A level she reads masked is
  // refused too: its group keys would be the stored values.
  const masked = maskedFieldNamesFor(app, tableName, [
    { role: access.userRole, groups: access.userGroups },
  ])
  const refused = fieldNames.some(
    (fieldName) =>
      !(table?.fields.some((f) => f.name === fieldName) ?? false) ||
      !canRead(access, fieldName) ||
      masked.has(fieldName)
  )
  return refused ? fieldPermissionDenied(c) : dayWindowRefusal(c, app, tableName)
}

/**
 * The first aggregated name the table does not have. It is refused as `sort`
 * refuses one, with the 404 a field the caller may not read gets — left to the
 * query it answered 400 on PostgreSQL, nothing on SQLite, and 500 on either
 * when it was not a column name at all; answered with a 400 of its own, it
 * told a hidden field from a missing one.
 */
function unknownAggregateField(
  aggregateFields: readonly string[],
  { app, tableName }: Pick<FieldAccessContext, 'app' | 'tableName'>
): string | undefined {
  const table = app.tables?.find((t) => t.name === tableName)
  return aggregateFields.find(
    (fieldName) => !isSystemField(fieldName) && !table?.fields.some((f) => f.name === fieldName)
  )
}

/**
 * The first `min`/`max` field with no order the answer could mean: `min` and
 * `max` order numbers and dates, and a field of any other kind is refused
 * rather than left out.
 */
function unorderedAggregateField(
  aggregate: AggregateParams,
  { app, tableName }: Pick<FieldAccessContext, 'app' | 'tableName'>
): string | undefined {
  return [...(aggregate.min ?? []), ...(aggregate.max ?? [])].find(
    (fieldName) => minMaxKindOf(app, tableName, fieldName) === 'refused'
  )
}

/**
 * The first `sum`/`avg`/percentile field that is not a number: they add or rank values, so a
 * text, a choice, a date or a lookup copying one is refused rather than
 * answered with `0` (SQLite) or a driver error (PostgreSQL). A lookup is judged
 * as the field it copies, as `min`/`max` judge it; a kind this list does not
 * know (`unknown`) is left to the query.
 */
function nonNumericAggregateField(
  aggregate: AggregateParams,
  { app, tableName }: Pick<FieldAccessContext, 'app' | 'tableName'>
): string | undefined {
  const numeric = [
    ...(aggregate.sum ?? []),
    ...(aggregate.avg ?? []),
    ...percentileFieldsOf(aggregate),
  ]
  return numeric.find((fieldName) => {
    const kind = minMaxKindOf(app, tableName, fieldName)
    return kind !== 'number' && kind !== 'unknown'
  })
}

/**
 * Whether an aggregated field is one the read must refuse: a name the table
 * does not have, a field the caller may not read, or a distinct count over a
 * field she reads masked, which would count its stored values. An empty count
 * stays: the masked text is empty exactly when the stored one is.
 */
const deniesAggregateField = (
  aggregateFields: readonly string[],
  aggregate: AggregateParams,
  access: FieldAccessContext
): boolean =>
  unknownAggregateField(aggregateFields, access) !== undefined ||
  aggregateFields.some(
    (fieldName) => !canRead(access, fieldName) && access.grantedField?.(fieldName) !== true
  ) ||
  countsMaskedValues(aggregate, access)

/** Whether `aggregate` counts the distinct values of a field the caller reads masked. */
const countsMaskedValues = (aggregate: AggregateParams, access: FieldAccessContext): boolean => {
  const counted = aggregate.countDistinct ?? []
  if (counted.length === 0) return false
  const masked = maskedFieldNamesFor(access.app, access.tableName, [
    { role: access.userRole, groups: access.userGroups },
  ])
  return counted.some((field) => masked.has(field))
}

/**
 * Validate aggregate parameter - ensure user has permission to read aggregated fields
 */
export function validateAggregateParam(
  aggregate: AggregateParams | undefined,
  access: FieldAccessContext
) {
  const { c } = access

  if (!aggregate) return undefined

  // Extract all field names from aggregate operations
  const aggregateFields = [
    ...(aggregate.sum ?? []),
    ...(aggregate.avg ?? []),
    ...(aggregate.min ?? []),
    ...(aggregate.max ?? []),
    ...percentileFieldsOf(aggregate),
    // A distinct or an empty count tells what a field holds as surely as a sum does.
    ...valueCountFieldsOf(aggregate),
  ]

  // A name the table does not have, a field the caller may not read and a
  // masked one counted get the same 404 (S1), before the shape check below can
  // tell them apart.
  if (deniesAggregateField(aggregateFields, aggregate, access)) return fieldPermissionDenied(c)

  const nonNumeric = nonNumericAggregateField(aggregate, access)
  if (nonNumeric !== undefined) {
    const message = `\`sum\` and \`avg\` take numbers, as the percentiles do; '${nonNumeric}' is not a number`
    return c.json({ success: false, message, code: 'VALIDATION_ERROR' }, 400)
  }

  const unordered = unorderedAggregateField(aggregate, access)
  if (unordered !== undefined) {
    const message = `\`min\` and \`max\` take numbers or dates; '${unordered}' is neither`
    return c.json({ success: false, message, code: 'VALIDATION_ERROR' }, 400)
  }

  return undefined
}
