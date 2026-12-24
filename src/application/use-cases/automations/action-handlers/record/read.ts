/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two read handlers of the `record` family: `record/read` (one row by its
 * primary key) and `record/list` (the set-shaped read), with the sort, paging
 * and selection readers only `record/list` uses.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { buildGuestSession } from '../../build-guest-session'
import { actionAttributes, tableProp } from '../shared'
import { runReadAccess, type RunReadAccess } from './caller-gate'
import { declaredFilterFields, toQueryFilter } from './filter-shape'
import {
  failureFromError,
  filterFieldRefusal,
  selectionFieldRefusal,
  sortFieldRefusal,
} from './filters'
import { aiStatusesWithRows, buildReadOutput } from './read-output'
import {
  filterForRun,
  listForRun,
  READ_REFUSAL,
  readableRows,
  runFieldSets,
  type RunFieldSets,
} from './read-scope'
import type { StepRequirements } from '../../run/types'
import type { ActionHandler, ActionOutcome, AutomationContext } from '../shared'
import type { QueryFilter } from '@/application/ports/repositories/tables/table-repository'
import type { App } from '@/domain/models/app'

/**
 * `record/read`'s only path: its AI statuses, then `getRecord` (one SELECT by id), in the
 * canonical `{ record, records }` envelope whichever operator produced it.
 */
const readByPrimaryKey = (
  target: { readonly app: App; readonly tableName: string; readonly recordId: string },
  access: RunReadAccess,
  automation: AutomationContext
): Effect.Effect<ActionOutcome, never, StepRequirements> =>
  Effect.gen(function* () {
    const { app, tableName, recordId } = target
    if (access.kind === 'refused') return READ_REFUSAL
    const repo = yield* TableRepository
    const result = yield* Effect.result(repo.getRecord(buildGuestSession(), tableName, recordId))
    if (result._tag === 'Failure') return failureFromError(result.failure)
    const read = result.success ?? undefined
    const ai = yield* aiStatusesWithRows({ ...target, access }, automation, read ? [read] : [])
    const record = ai.rows[0]
    const context = { app, tableName, access, automation, first: ai.projections }
    if (access.kind === 'system') return yield* buildReadOutput(record ? [record] : [], context)
    // A hand-started run reads as its starter: a row they may not read, or one that does
    // not exist, fails the step as the records API answers them; a column they may not read drops.
    if (record === undefined || !access.scope.admits(record)) return READ_REFUSAL
    const rows = yield* Effect.result(
      readableRows({ app, tableName, rows: [record], access, automation })
    )
    if (rows._tag === 'Failure') return failureFromError(rows.failure)
    return yield* buildReadOutput(rows.success, context)
  })

/** One decoded `record/list` sort key, with its direction already resolved. */
interface SortKey {
  readonly field: string
  readonly direction: 'asc' | 'desc'
}

/**
 * Read `props.sort` defensively into resolved sort keys.
 *
 * The schema already guarantees the shape for a decoded config, but a code
 * action invokes operators natively and skips decode entirely, so a malformed
 * entry has to degrade to "not a sort key" rather than reach SQL as `undefined`.
 *
 * Anything that is not exactly `'desc'` is ascending — the same default
 * `buildSortClause` applies downstream and the same one `releaseSortFromProps`
 * applies elsewhere. Restating it here rather than passing the raw value on
 * keeps the two from drifting into disagreeing about, say, `'DESC'`.
 */
const readSortKeys = (value: unknown): readonly SortKey[] => {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry): readonly SortKey[] => {
    if (!entry || typeof entry !== 'object') return []
    const { field, direction } = entry as { readonly field?: unknown; readonly direction?: unknown }
    if (typeof field !== 'string' || field === '') return []
    return [{ field, direction: direction === 'desc' ? 'desc' : 'asc' }]
  })
}

/**
 * Append `id ASC` as the FINAL ordering key unless the author already ordered
 * by `id` themselves.
 *
 * Applied whenever pagination is in play, not merely when `sort` is absent.
 * That distinction is the whole point: a page boundary falling inside a group
 * of rows tied on the author's sort key lets the engine return one of them on
 * both pages and neither on either — the same duplicate-and-skip defect an
 * unordered `OFFSET` has, arriving through a query that looks ordered. A TOTAL
 * order is the requirement, and only a unique column supplies one.
 *
 * `id` is exempt because ordering by it twice adds a no-op key that shows up in
 * every EXPLAIN and reads as a mistake.
 */
const withDeterministicTiebreak = (keys: readonly SortKey[]): readonly SortKey[] =>
  keys.some((key) => key.field === 'id') ? keys : [...keys, { field: 'id', direction: 'asc' }]

/**
 * Compile sort keys into the repository port's existing `field:dir,field:dir`
 * string.
 *
 * The port needs no change for sorting at all — `buildOrderByClause` already
 * compiles multi-key strings, single-select CASE ordering included. Encoding
 * here rather than widening the port keeps `record/list` from becoming the one
 * caller with a bespoke sort protocol.
 *
 * The encoding is only unambiguous because `,` and `:` cannot appear in a
 * resolvable column name, which {@link sortFieldRefusal} has already enforced
 * by the time this runs. That ordering is deliberate, not incidental.
 */
const sortToPortString = (keys: readonly SortKey[]): string | undefined =>
  keys.length > 0 ? keys.map((key) => `${key.field}:${key.direction}`).join(',') : undefined

/** Read an optional non-negative integer prop, or undefined when absent/unusable. */
const optionalIntProp = (
  props: Readonly<Record<string, unknown>>,
  key: string
): number | undefined => {
  const raw = props[key]
  return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : undefined
}

/**
 * Read `props.fields` into a non-empty selection, or undefined for "no trim".
 *
 * An empty array reaches undefined rather than "select nothing": the schema
 * rejects `fields: []` at decode, so the only way here is a code action, and
 * returning every column is the safer of the two readings of a selection that
 * selects nothing.
 */
const readFieldNames = (value: unknown): readonly string[] | undefined => {
  if (!Array.isArray(value)) return undefined
  const names = value.filter((name): name is string => typeof name === 'string' && name !== '')
  return names.length > 0 ? names : undefined
}

/**
 * Adjudicate a `record/list`'s two author-supplied identifier surfaces, or
 * return the refusal that stops it before any SQL is built.
 *
 * Both refusals run ahead of the query for the same reason: on SQLite an
 * unknown double-quoted identifier is not an error but a string LITERAL. In a
 * filter that makes `"knid" = 'knid'` true on every row and hands the ENTIRE
 * table to whoever supplied the name; in an ORDER BY it makes every row sort by
 * the same constant, so the rows come back unordered with a SUCCESSFUL run.
 * Postgres raises 42703 for both and fails closed, which is precisely why
 * neither can be left to the engine to catch.
 *
 * A filter that is PRESENT but compiles to zero conditions is refused too. An
 * absent filter legitimately means "every non-deleted row"; an empty one means
 * the author expressed a restriction that evaporated, and reading it as "match
 * everything" is how a read becomes a full-table disclosure.
 */
const listRefusal = (config: {
  readonly tableName: string
  readonly filterPresent: boolean
  readonly queryFilter: QueryFilter | undefined
  readonly sortKeys: readonly SortKey[]
  readonly selectedFields: readonly string[]
  readonly known: RunFieldSets
}): string | undefined => {
  const { tableName, filterPresent, queryFilter, sortKeys, selectedFields, known } = config
  if (filterPresent && queryFilter === undefined) {
    return 'record.list filter must contain at least one condition'
  }
  const filterRefusal =
    queryFilter === undefined
      ? undefined
      : filterFieldRefusal(tableName, queryFilter, known.filterable)
  if (filterRefusal !== undefined) {
    return `record.list could not resolve its filter: ${filterRefusal.message}`
  }
  const orderRefusal = sortFieldRefusal(
    tableName,
    sortKeys.map((key) => key.field),
    known.filterable
  )
  if (orderRefusal !== undefined) {
    return `record.list could not resolve its sort: ${orderRefusal.message}`
  }
  const selectionRefusal = selectionFieldRefusal(tableName, selectedFields, known.selectable)
  return selectionRefusal === undefined
    ? undefined
    : `record.list could not resolve its fields: ${selectionRefusal.message}`
}

/**
 * `record/read` handler — fetch a single record by primary key.
 *
 * Since the `record.read` split this is the ONLY thing `read` does: `props.id` is required
 * by the schema and `props.filter` is refused at decode. The missing-id
 * guard below is therefore unreachable from a decoded config; it exists for
 * a code-action invoking `record.read` natively (skipping schema
 * validation), which must get a clean failure rather than a NPE inside the
 * repository.
 */
export const handleRecordRead: ActionHandler = (action, app, automation) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const tableName = tableProp(props)
    if (!tableName) {
      return { status: 'failure', error: 'record.read requires a table name' } as const
    }
    const idRaw = props['id']
    const idValue = typeof idRaw === 'string' && idRaw !== '' ? idRaw : undefined
    if (idValue === undefined) {
      return { status: 'failure', error: 'record.read requires props.id' } as const
    }
    return yield* readByPrimaryKey(
      { app, tableName, recordId: idValue },
      yield* runReadAccess(app, automation, tableName),
      automation
    )
  }).pipe(
    Effect.withSpan('automations.handle-record-read', { attributes: actionAttributes(action) })
  )

/**
 * The query half of `record/list`: page, order, scope, fetch, trim.
 *
 * The implicit `id ASC` is appended only when a page is actually being cut. An
 * unpaged list returns the whole set, so ties within it can neither hide nor
 * duplicate a row, and adding a key the author never wrote would change the
 * ordering they DID ask for.
 *
 * Each optional argument reaches the port as an explicit `undefined` rather than
 * a conditional spread: the port destructures its config, so an absent key and
 * an undefined one reach the query builders identically.
 */
const runListQuery = (config: {
  readonly app: App
  readonly tableName: string
  readonly props: Readonly<Record<string, unknown>>
  readonly access: RunReadAccess
  readonly queryFilter: QueryFilter | undefined
  readonly sortKeys: readonly SortKey[]
  readonly fields: readonly string[] | undefined
  readonly automation: AutomationContext
}): Effect.Effect<ActionOutcome, never, StepRequirements> =>
  Effect.gen(function* () {
    const { app, tableName, props, access, queryFilter, sortKeys, fields, automation } = config
    const limit = optionalIntProp(props, 'limit')
    const offset = optionalIntProp(props, 'offset')
    const paginates = limit !== undefined || offset !== undefined
    const sort = sortToPortString(paginates ? withDeterministicTiebreak(sortKeys) : sortKeys)
    const asked = { app, automation, tableName, queryFilter, access }
    const scoped = yield* filterForRun({ operator: 'record.list', ...asked })
    if (!scoped.resolved) return scoped.outcome
    const { filter } = scoped
    if (filter === 'nothing') return yield* buildReadOutput([], config)
    const q = { app, tableName, access, automation, filter, sort, limit, offset }
    const result = yield* Effect.result(listForRun({ ...q, fields }))
    if (result._tag === 'Failure') return failureFromError(result.failure)
    const ai = yield* aiStatusesWithRows(config, automation, result.success)
    const context = { app, tableName, access, automation, fields, first: ai.projections }
    const read = yield* Effect.result(
      readableRows({ app, tableName, rows: ai.rows, access, automation: config.automation })
    )
    if (read._tag === 'Failure') return failureFromError(read.failure)
    return yield* buildReadOutput(read.success, context)
  })

/**
 * `record/list` handler — the set-shaped read.
 *
 * Owns all four dimensions the `record.read` split split out of `record/read`: which rows
 * (`filter`), in what order (`sort`), how many and from where (`limit` /
 * `offset`), carrying which columns (`fields`). Ordering and paging are pushed
 * into SQL; only the payload trim is applied in memory.
 *
 * Omitting `filter` entirely is legal and means "every non-deleted row"; only a
 * filter that is PRESENT but empty is refused.
 *
 * `app` is threaded into the repository call and it is load-bearing rather than
 * incidental. Without it `buildSortClause` cannot see a `single-select` field's
 * declared options, so it falls through to a plain `"status" ASC` and orders
 * the labels ALPHABETICALLY instead of by declared option index — a quiet wrong
 * answer on a successful run, which is the failure mode this whole surface is
 * built to avoid.
 */
export const handleRecordList: ActionHandler = (action, app, automation) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const tableName = tableProp(props)
    if (!tableName) {
      return { status: 'failure', error: 'record.list requires a table name' } as const
    }
    const access = yield* runReadAccess(app, automation, tableName)
    if (access.kind === 'refused') return READ_REFUSAL

    const queryFilter = toQueryFilter(props['filter'], declaredFilterFields(app, tableName).table)
    const sortKeys = readSortKeys(props['sort'])
    const fields = readFieldNames(props['fields'])

    const refusal = listRefusal({
      tableName,
      filterPresent: props['filter'] !== undefined,
      queryFilter,
      sortKeys,
      selectedFields: fields ?? [],
      known: runFieldSets(app, tableName, access),
    })
    if (refusal !== undefined) {
      return { status: 'failure', error: refusal } as const
    }

    return yield* runListQuery({
      ...{ app, tableName, props, access, queryFilter, sortKeys, fields },
      automation,
    })
  }).pipe(
    Effect.withSpan('automations.handle-record-list', { attributes: actionAttributes(action) })
  )
