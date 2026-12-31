/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { withReaderConditions } from '@/application/use-cases/tables/list-filter-for-reader'
import { filterShapeRefusal } from '@/domain/models/api/tables/list-parameter-bounds'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  describeUnknownRelativeDate,
  resolveFilterRelativeDates,
  relativeDateClockAt,
  unknownRelativeDateTokens,
  type RelativeDateClock,
} from '@/domain/models/app/pages/components/relative-date-filter'
import {
  FILTER_OPERATOR_VOCABULARY,
  isVocabularyTerm,
  unknownTermRefusal,
} from '@/domain/models/app/tables/closed-vocabulary'
import { withMaskedFieldConditions } from '@/domain/models/app/tables/data-protection-service'
import { maskedFieldNamesFor } from '@/domain/models/app/tables/field-read-filter-service'
import { momentFieldReader } from '@/domain/models/app/tables/fields/field-types/date-time/moment-field-types-service'
import {
  declaredFieldTypeOf,
  filterConditionFit,
} from '@/domain/models/app/tables/filter-value-fit-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { validateFilterParam } from './field-permission-validation'
import { parseFilterParameter } from './filter-parser'
import { parseFormulaToFilter } from './formula-parser'
import { boundRefusal } from './list-bounds-validation'
import { mergeFilters, type FilterStructure } from './row-level-read-helpers'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

type FilterResult =
  | { readonly error: false; readonly value: FilterStructure }
  | { readonly error: true; readonly response?: Response }

/**
 * Parse the caller-supplied filter (formula or standard filter) and check every
 * field it names against the caller's field-read permissions.
 *
 * The permission check belongs HERE, at the single point where a request
 * becomes a filter, for two reasons:
 *
 *  - It is the last place the filter is still purely the CALLER's. Downstream,
 *    `buildListFilter` merges the saved view's filter, the `?q=` search group
 *    and the row-level read predicate into the same tree; validating after that
 *    checks server-authored clauses against the caller (see the warning on
 *    `validateFilterParam`).
 *  - It covers every shape at once. `?filterByFormula=`, `?filter=` as JSON and
 *    `?filter=field:value` all converge on one value here, so the rule is
 *    stated once instead of once per parser.
 */
export function parseFilter(
  c: Context,
  app: App,
  tableName: string,
  caller: Readonly<{
    userRole: string
    userGroups: readonly string[]
    param?: string
    also?: FilterStructure
  }>
): FilterResult {
  const { userRole, userGroups } = caller
  const sent = parseRequestFilter(c, app, tableName, caller.param ?? 'filter')
  if (sent.error) return sent
  // `also`: a condition another parameter of the request stands for, held to the same checks.
  const parsed = caller.also ? { value: mergeFilters(sent.value, caller.also) } : sent

  const denied = validateFilterParam(parsed.value, { app, tableName, userRole, userGroups, c })
  if (denied) return { error: true, response: denied }
  // After the permission check, so a field they may not read is refused, never described.
  const nonBoolean = refuseNonBooleanOperand(c, app, tableName, parsed.value)
  if (nonBoolean !== undefined) return nonBoolean
  const fields = app.tables?.find((table) => table.name === tableName)?.fields
  const mistyped = refuseMistypedCondition(c, parsed.value, declaredFieldTypeOf(fields))
  if (mistyped !== undefined) return mistyped
  // Every condition compared as the records list compares it for THIS reader:
  // the translated, linked, related-text, list-of-people and masked rewrites,
  // chained in one place (`list-filter-for-reader.ts`).
  const signedOut = isGuestSession(getSessionContext(c)?.userId)
  const reader = { role: userRole, groups: userGroups, signedOut }
  return { error: false, value: withReaderConditions(parsed.value, { app, tableName, reader }) }
}

/**
 * `isTrue` / `isFalse` compare a column with a boolean. On a column holding
 * none, PostgreSQL would fail the query and SQLite match no row; the request is refused
 * instead, naming the field and what the operator takes.
 */
function refuseNonBooleanOperand(
  c: Context,
  app: App,
  tableName: string,
  filter: unknown
): FilterResult | undefined {
  const fields = app.tables?.find((table) => table.name === tableName)?.fields ?? []
  const leaf = firstLeafWhere(filter, (candidate) =>
    BOOLEAN_OPERATORS.has(candidate.operator)
      ? !holdsBoolean(app, fields, fieldNamed(fields, candidate.field))
      : false
  )
  if (leaf === undefined) return undefined
  return {
    error: true,
    response: c.json(
      {
        success: false,
        message: `The "${leaf.operator}" operator takes a checkbox or a boolean formula; field "${leaf.field}" holds neither.`,
        code: 'BAD_REQUEST',
      },
      400
    ),
  }
}

/**
 * A condition whose value its field cannot hold (a word compared with a
 * number) or whose operator matches text on a number, refused before any query
 * runs (`filter-value-fit-service.ts`), so both engines answer the same `400`
 * naming the field. After the permission check, like {@link refuseNonBooleanOperand}.
 */
function refuseMistypedCondition(
  c: Context,
  filter: unknown,
  typeOf: (field: string) => string | undefined
): FilterResult | undefined {
  const fitOf = (leaf: FilterLeaf) =>
    filterConditionFit(typeOf(leaf.field), leaf.operator, leaf.value)
  const leaf = firstLeafWhere(filter, (candidate) => fitOf(candidate) !== 'fits')
  if (leaf === undefined) return undefined
  const message =
    fitOf(leaf) === 'mistyped-operator'
      ? `The "${leaf.operator}" operator matches text; field "${leaf.field}" holds a number.`
      : `Field "${leaf.field}" is a "${typeOf(leaf.field)}" field and cannot hold the value it is compared with.`
  return { error: true, response: c.json({ success: false, message, code: 'BAD_REQUEST' }, 400) }
}

/**
 * Shape the request into a filter, without permission checking. `param` names
 * the query parameter holding it — `filter`, or a ratio side on the aggregate
 * read, which takes the same grammar; `filterByFormula` only stands for `filter`.
 */
function parseRequestFilter(c: Context, app: App, tableName: string, param: string): FilterResult {
  const filterByFormula = param === 'filter' ? c.req.query('filterByFormula') : undefined
  if (!filterByFormula) return parseFilterInput(c, app, tableName, param)
  const parsedFormula = parseFormulaToFilter(filterByFormula)
  // Its length was bounded before it was parsed; its conditions are counted here.
  const overBound = parsedFormula && filterShapeRefusal('filterByFormula', parsedFormula)
  if (overBound) return { error: true, response: boundRefusal(c, overBound) }
  return parsedFormula ? { error: false, value: parsedFormula } : { error: true }
}

/** Shape the `param` query parameter into a filter, without permission checking. */
function parseFilterInput(c: Context, app: App, tableName: string, param: string): FilterResult {
  const fields = app.tables?.find((table) => table.name === tableName)?.fields ?? []
  const parsedFilterResult = parseFilterParameter({
    filterParam: c.req.query(param),
    c,
    fieldTypeOf: declaredFieldTypeOf(fields),
  })
  if (!parsedFilterResult.success) return { error: true, response: parsedFilterResult.error }

  const notAnAndList = refuseNonAndTopLevel(c, parsedFilterResult.filter)
  if (notAnAndList !== undefined) return notAnAndList

  // A value that claims to be a relative date but is outside the grammar is
  // refused, as it is at boot for a page filter — forwarded, it would reach
  // the database as a literal string and match nothing, or whatever that
  // database's own date parser makes of it.
  const [unknown] = unknownRelativeDateTokens(parsedFilterResult.filter)
  if (unknown !== undefined) {
    return {
      error: true,
      response: c.json(
        { success: false, message: describeUnknownRelativeDate(unknown), code: 'BAD_REQUEST' },
        400
      ),
    }
  }

  // An operator the records API does not implement is the caller's mistake,
  // answered 400 with the whole vocabulary, before the filter is compiled.
  const unknownOperator = firstUnknownOperator(parsedFilterResult.filter)
  if (unknownOperator !== undefined) {
    return {
      error: true,
      response: c.json(
        {
          success: false,
          message: unknownTermRefusal({
            kind: 'filter operator',
            value: unknownOperator.operator,
            subject: `field "${unknownOperator.field}"`,
            vocabulary: FILTER_OPERATOR_VOCABULARY,
          }),
          code: 'BAD_REQUEST',
        },
        400
      ),
    }
  }

  const malformedRange = refuseMalformedBetween(c, parsedFilterResult.filter)
  if (malformedRange !== undefined) return malformedRange

  // A relative date token in a value names a day of THIS request in the
  // instance zone, resolved here rather than left to the database's own date
  // parser; against a moment field, the instant that day begins.
  // `SOVRIUM_DEV_CLOCK` pins that day on a development server.
  return {
    error: false,
    value: resolveFilterRelativeDates(
      parsedFilterResult.filter,
      requestDateClock(c),
      momentFieldReader(fields, app.tables)
    ),
  }
}

/**
 * The clock this request reads relative dates against (`$today`, `$now-1h`):
 * one reading of the server's clock, which `SOVRIUM_DEV_CLOCK` pins on a
 * development server, its day counted in the instance zone
 * (`SOVRIUM_TIMEZONE`, else UTC), both read off the environment of the server
 * answering `c`. A view's filters and a caller's `?filter=` read the same.
 */
export const requestDateClock = (c: Context): RelativeDateClock => {
  const env = requestEnv(c)
  return relativeDateClockAt(serverNow(env), instanceZoneId(env))
}

/** Why a filter that is not an `and` list is refused, naming the shape `?filter` takes. */
const NOT_AN_AND_LIST_REFUSAL =
  'A filter is an "and" list: {"and": [{"field": ..., "operator": ..., "value": ...}]}. A flat object, a lone condition, a bare array or a top-level "or" is not supported.'

/** Whether a parsed `?filter` is the `and` list the API takes. */
const isAndList = (filter: unknown): boolean =>
  typeof filter === 'object' &&
  filter !== null &&
  !Array.isArray(filter) &&
  !('or' in filter) &&
  Array.isArray((filter as { readonly and?: unknown }).and)

/**
 * The top level of `?filter` is an `and` list. Any other shape — a flat object
 * (`{"stage":"Won"}`), one bare condition, a bare array, a top-level `or` — is refused,
 * naming the shape the API takes: answering every row instead could not be told from a
 * filter that matched everything. `undefined` when there is no filter or it is an `and`
 * list.
 */
const refuseNonAndTopLevel = (c: Context, filter: unknown): FilterResult | undefined =>
  filter === undefined || isAndList(filter)
    ? undefined
    : {
        error: true,
        response: c.json(
          { success: false, message: NOT_AN_AND_LIST_REFUSAL, code: 'BAD_REQUEST' },
          400
        ),
      }

/** The operators that compare a column with a boolean. */
const BOOLEAN_OPERATORS: ReadonlySet<string> = new Set(['isTrue', 'isFalse'])

type TableField = NonNullable<NonNullable<App['tables']>[number]['fields']>[number]

const fieldNamed = (fields: readonly TableField[], name: string): TableField | undefined =>
  fields.find((field) => field.name === name)

/**
 * Whether a field holds a boolean: a checkbox, a formula whose `resultType` is
 * `boolean`, or a lookup of a field that holds one on the related table. A
 * field the table does not declare is left to the checks that own unknown names.
 */
const holdsBoolean = (
  app: App,
  fields: readonly TableField[],
  field: TableField | undefined
): boolean => {
  if (field === undefined || field.type === 'checkbox') return true
  if (field.type === 'formula') return 'resultType' in field && field.resultType === 'boolean'
  const target = lookupTarget(app, fields, field)
  return target !== undefined && target.type !== 'lookup' && holdsBoolean(app, [], target)
}

/** The field a lookup reads on the related table, or `undefined` for any other field. */
const lookupTarget = (
  app: App,
  fields: readonly TableField[],
  field: TableField
): TableField | undefined => {
  if (field.type !== 'lookup' || !('relationshipField' in field) || !('relatedField' in field)) {
    return undefined
  }
  const relationship = fieldNamed(fields, field.relationshipField)
  if (relationship === undefined || !('relatedTable' in relationship)) return undefined
  const related = app.tables?.find((table) => table.name === relationship.relatedTable)
  return fieldNamed(related?.fields ?? [], field.relatedField)
}

/** A condition of a filter tree: the field it names, its operator and its value. */
interface FilterLeaf {
  readonly field: string
  readonly operator: string
  readonly value?: unknown
}

/** The first condition, depth first, for which `test` holds. */
function firstLeafWhere(
  node: unknown,
  test: (leaf: FilterLeaf) => boolean
): FilterLeaf | undefined {
  if (Array.isArray(node)) {
    return node.reduce<FilterLeaf | undefined>(
      (found, child) => found ?? firstLeafWhere(child, test),
      undefined
    )
  }
  if (typeof node !== 'object' || node === null) return undefined
  const record = node as Readonly<Record<string, unknown>>
  if ('operator' in record) {
    const leaf = {
      field: String(record['field']),
      operator: String(record['operator']),
      value: record['value'],
    }
    return test(leaf) ? leaf : undefined
  }
  return firstLeafWhere(record['and'], test) ?? firstLeafWhere(record['or'], test)
}

/**
 * The first `between` condition, depth first, whose value is not two bounds.
 * Compiled, one bound or three would match nothing and read as "no record".
 */
function firstMalformedBetween(node: unknown): FilterLeaf | undefined {
  if (Array.isArray(node)) {
    return node.reduce<FilterLeaf | undefined>(
      (found, child) => found ?? firstMalformedBetween(child),
      undefined
    )
  }
  if (typeof node !== 'object' || node === null) return undefined
  const record = node as Readonly<Record<string, unknown>>
  if ('operator' in record) {
    const { value } = record
    return record['operator'] === 'between' && !(Array.isArray(value) && value.length === 2)
      ? { field: String(record['field']), operator: 'between' }
      : undefined
  }
  return firstMalformedBetween(record['and']) ?? firstMalformedBetween(record['or'])
}

/** A `between` condition whose value is not two bounds, refused naming the field. */
const refuseMalformedBetween = (c: Context, filter: unknown): FilterResult | undefined => {
  const leaf = firstMalformedBetween(filter)
  if (leaf === undefined) return undefined
  return {
    error: true,
    response: c.json(
      {
        success: false,
        message: `The "between" operator on field "${leaf.field}" takes a two-item value, [low, high].`,
        code: 'BAD_REQUEST',
      },
      400
    ),
  }
}

/** The first leaf, depth first, whose operator is not a records-API operator. */
const firstUnknownOperator = (node: unknown): FilterLeaf | undefined =>
  firstLeafWhere(node, (leaf) => !isVocabularyTerm(FILTER_OPERATOR_VOCABULARY, leaf.operator))

/**
 * The export's filter with every condition on a field the caller reads masked
 * made to match nothing, as on the records list: the stored text is never
 * compared for her.
 */
export function withoutMaskedComparisons<F>(
  app: App,
  tableName: string,
  caller: { readonly userRole: string; readonly userGroups: readonly string[] },
  filter: F
): F {
  const callers = [{ role: caller.userRole, groups: caller.userGroups }]
  return withMaskedFieldConditions(filter, maskedFieldNamesFor(app, tableName, callers))
}
