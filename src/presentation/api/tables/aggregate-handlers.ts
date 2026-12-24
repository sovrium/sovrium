/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { createAggregateRecordsProgram } from '@/application/use-cases/tables/aggregate-records-program'
import { readerRowsOf, type ReaderRows } from '@/application/use-cases/tables/row-read-admission'
import { aggregateRecordsResponseSchema } from '@/domain/models/api/tables/aggregate'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { readBinCut, type BinCut } from '@/domain/models/app/tables/aggregate-bins-service'
import { describeUnknownPercentile } from '@/domain/models/app/tables/aggregate-percentile-service'
import { describeValueCountWithoutField } from '@/domain/models/app/tables/aggregate-value-count-service'
import { minMaxKindOf } from '@/domain/models/app/tables/min-max-order-service'
import { fieldReadOnEveryAdmittedRow } from '@/domain/models/app/tables/row-read-admission-service'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { withDispatchedRowCounts } from '@/presentation/api/runtime/shared-row-counts'
import { validateAggregateParam, validateGroupByParam } from './field-permission-validation'
import { listBoundsRefusal } from './list-bounds-validation'
import { parseFilter } from './list-records-filter'
import { buildSearchFilter } from './list-records-search'
import { parseAggregateParam, unknownPercentileIn, valueCountWithoutFieldIn } from './param-parsers'
import { guardForTable } from './row-level-guard'
import { buildListFilter, checkListReadGate, mergeFilters } from './row-level-read-helpers'
import type { FilterStructure } from './row-level-read-helpers'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { GroupInterval } from '@/application/ports/repositories/tables/table-repository'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * `GET /api/tables/:tableId/aggregate` — the figures a KPI or a chart draws,
 * computed by the database over every record the filter matches.
 *
 * Every gate is the list endpoint's, in the list endpoint's order: the table
 * read gate and its row-level rule, the filter's field check (the `q` search
 * term is ANDed in, over the readable text fields only), then the
 * aggregated and grouped fields' read check — each refusal a `404`, so a hidden
 * field and a missing one cannot be told apart (S1). A grouping wider than the
 * cap, a calendar interval on a field that holds no date, an hour or minute on
 * a field that holds no time, a percentile outside the five, a value count
 * without a field, or bins the read cannot cut, is a `400`.
 */

const INTERVALS: ReadonlySet<string> = new Set([
  'minute',
  'hour',
  'day',
  'week',
  'month',
  'quarter',
  'year',
])

/** The buckets shorter than a day: a `date` holds no hour, so they take a datetime. */
const SUB_DAY_INTERVALS: ReadonlySet<string> = new Set(['minute', 'hour'])

/** A single grouping field, trimmed; the aggregate read groups by one field. */
const readGroupBy = (c: Context): string | undefined => {
  const raw = c.req.query('groupBy')?.trim()
  return raw === undefined || raw === '' ? undefined : raw
}

/** A `400` for a request the read cannot answer as asked. */
const badRequest = (c: Context, message: string): Response =>
  c.json({ success: false, message, code: 'VALIDATION_ERROR' }, 400)

/**
 * The interval, when it can apply: it buckets a date, so it needs a grouping
 * field that holds one. Answers a `400` response otherwise.
 */
const readInterval = (
  c: Context,
  input: { readonly app: App; readonly tableName: string; readonly groupBy: string | undefined }
): { readonly interval?: GroupInterval } | Response => {
  const raw = c.req.query('interval')
  if (raw === undefined || raw === '') return {}
  if (!INTERVALS.has(raw)) return badRequest(c, `Unknown interval '${raw}'`)
  const kind =
    input.groupBy === undefined
      ? undefined
      : minMaxKindOf(input.app, input.tableName, input.groupBy)
  if (kind !== 'date' && kind !== 'date-time') {
    return badRequest(c, 'An interval groups by a date or datetime field; name one in groupBy')
  }
  if (SUB_DAY_INTERVALS.has(raw) && kind !== 'date-time') {
    return badRequest(
      c,
      `An interval of a ${raw} groups by a datetime field; a date holds no ${raw}`
    )
  }
  return { interval: raw as GroupInterval }
}

/**
 * The cut a binned read asks for, when it can apply: a number `groupBy`, and
 * never beside `interval` (a date is bucketed by calendar instead). Answers a
 * `400` response otherwise, naming both keys.
 */
const readBins = (
  c: Context,
  input: { readonly app: App; readonly tableName: string; readonly groupBy: string | undefined }
): { readonly bins?: BinCut } | Response => {
  const cut = readBinCut({ binWidth: c.req.query('binWidth'), binCount: c.req.query('binCount') })
  if (cut === undefined) return {}
  if ('refusal' in cut) return badRequest(c, cut.refusal)
  const param = 'width' in cut ? 'binWidth' : 'binCount'
  if (c.req.query('interval')) {
    return badRequest(c, `${param} cannot be sent with interval: a date is bucketed by interval`)
  }
  if (input.groupBy === undefined) return badRequest(c, `${param} cuts a groupBy field; name one`)
  const kind = minMaxKindOf(input.app, input.tableName, input.groupBy)
  if (kind !== 'number' && kind !== 'unknown') {
    return badRequest(c, `${param} cuts a number field; '${input.groupBy}' holds no number`)
  }
  return { bins: cut }
}

type ParsedFilter = ReturnType<typeof parseFilter> & { readonly error: false }

/** A ratio's two sides, each the caller's conditions as `filter` would carry them. */
interface RatioSides {
  readonly numerator: ParsedFilter['value']
  readonly denominator: ParsedFilter['value']
}

/** The read's question once every gate has passed it, or the refusal to answer. */
type ReadAggregateQuestion =
  | Response
  | {
      readonly filter: ParsedFilter
      readonly aggregate: ReturnType<typeof parseAggregateParam>
      readonly groupBy: string | undefined
      readonly interval: { readonly interval?: GroupInterval }
      readonly bins: { readonly bins?: BinCut }
      readonly ratio: RatioSides | undefined
    }

interface ReadAccess {
  readonly app: App
  readonly tableName: string
  readonly userRole: string
  readonly userGroups: readonly string[]
  /** The rows the reader may list, and the grants that admit them. */
  readonly rows: ReaderRows
  readonly signedOut: boolean
}

/**
 * The ratio's two sides, parsed and field-checked exactly as `filter` is, or
 * `undefined` when no ratio is asked. One side without the other is a `400`.
 */
const readRatioSides = (c: Context, access: ReadAccess): RatioSides | undefined | Response => {
  const { app, tableName, userRole, userGroups } = access
  const sent = ['numerator', 'denominator'].filter((side) => Boolean(c.req.query(side)))
  if (sent.length === 0) return undefined
  if (sent.length === 1) return badRequest(c, 'A ratio needs both numerator and denominator')
  const numerator = parseFilter(c, app, tableName, { userRole, userGroups, param: 'numerator' })
  if (numerator.error) return numerator.response ?? badRequest(c, 'Invalid numerator')
  const denominator = parseFilter(c, app, tableName, { userRole, userGroups, param: 'denominator' })
  if (denominator.error) return denominator.response ?? badRequest(c, 'Invalid denominator')
  return { numerator: numerator.value, denominator: denominator.value }
}

/**
 * The refusal of an `aggregate` entry the grammar would otherwise drop, so the
 * figure would be missing without a reason: a percentile outside the five, or
 * a value count with no field.
 */
const aggregateGrammarRefusal = (raw: string | undefined): string | undefined => {
  const unknownPercentile = unknownPercentileIn(raw)
  if (unknownPercentile !== undefined) return describeUnknownPercentile(unknownPercentile)
  const fieldless = valueCountWithoutFieldIn(raw)
  return fieldless === undefined ? undefined : describeValueCountWithoutField(fieldless)
}

/** The filter, the figures and the grouping, each checked as the list endpoint checks it. */
export const readQuestion = (c: Context, access: ReadAccess): ReadAggregateQuestion => {
  const { app, tableName, userRole, userGroups } = access
  // The read gates have passed: the bounds come before any parameter is parsed.
  const overBound = listBoundsRefusal(c)
  if (overBound) return overBound
  const filter = parseFilter(c, app, tableName, { userRole, userGroups })
  if (filter.error) return filter.response ?? badRequest(c, 'Invalid filter')
  const grammar = aggregateGrammarRefusal(c.req.query('aggregate'))
  if (grammar !== undefined) return badRequest(c, grammar)
  const aggregate = parseAggregateParam(c.req.query('aggregate'))
  const groupBy = readGroupBy(c)
  // A figure runs over a field the reader's grants show her on every row she lists.
  const reader = { role: userRole, groups: userGroups, signedOut: access.signedOut }
  const grantedField = (field: string): boolean =>
    fieldReadOnEveryAdmittedRow({ app, tableName, reader }, access.rows, field)
  const fieldError =
    validateAggregateParam(aggregate, { ...access, c, grantedField }) ??
    validateGroupByParam(groupBy, { ...access, c })
  if (fieldError) return fieldError
  // Before the interval, whose refusal of a number field would not name the bins.
  const bins = readBins(c, { app, tableName, groupBy })
  if (bins instanceof Response) return bins
  const interval = readInterval(c, { app, tableName, groupBy })
  if (interval instanceof Response) return interval
  const ratio = readRatioSides(c, access)
  if (ratio instanceof Response) return ratio
  return { filter, aggregate, groupBy, interval, bins, ratio }
}

/**
 * Each ratio side's full filter — the read's own AND the side's conditions,
 * under the same row rule — or `'empty'` when that rule admits nothing.
 */
export const ratioFilters = (
  build: (filter: FilterStructure) => FilterStructure | 'empty' | 'reject',
  requested: FilterStructure,
  ratio: RatioSides
): { readonly numerator: FilterStructure; readonly denominator: FilterStructure } | 'empty' => {
  const numerator = build(mergeFilters(requested, ratio.numerator))
  const denominator = build(mergeFilters(requested, ratio.denominator))
  return typeof numerator === 'string' || typeof denominator === 'string'
    ? 'empty'
    : { numerator, denominator }
}

/** A cut over no value: no range, the width kept when it was given. */
const noRanges = (cut: BinCut) => ({
  start: null,
  width: 'width' in cut ? cut.width : null,
  count: 0,
})

/** Every figure over no records: what a row rule admitting nothing answers. */
export const emptyAnswer = (question: {
  readonly groupBy?: string
  readonly ratio?: RatioSides
  readonly bins: { readonly bins?: BinCut }
}) => ({
  aggregations: { count: 0 },
  ...(question.ratio ? { ratio: { numerator: 0, denominator: 0, percent: null } } : {}),
  ...(question.groupBy ? { groups: [] } : {}),
  ...(question.bins.bins ? { bins: noRanges(question.bins.bins) } : {}),
})

/**
 * The question, asked of exactly the rows the reader's list returns her: a
 * reader who may list none of them is answered as for a missing table.
 */
const readReaderQuestion = (
  c: Context,
  access: Omit<ReadAccess, 'rows' | 'signedOut'> & { readonly session: UserSession }
) => {
  const { app, tableName, session, userRole, userGroups } = access
  const reader = { session, role: userRole, groups: userGroups }
  return Effect.map(
    readerRowsOf(app, tableName, reader),
    (
      rows
    ): Response | (Exclude<ReadAggregateQuestion, Response> & { readonly rows: ReaderRows }) => {
      if (rows.admission.kind === 'no-row') return notFound(c)
      const signedOut = isGuestSession(session.userId)
      const question = readQuestion(c, { app, tableName, userRole, userGroups, rows, signedOut })
      return question instanceof Response ? question : { ...question, rows }
    }
  )
}

export function handleAggregateRecords(c: Context, app: App) {
  return runHandlerEffect(c, answerFailures(c, aggregateResponse(c, app)))
}

/** Gate and answer an aggregate read, as one program. */
const aggregateResponse = (c: Context, app: App) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const table = app.tables?.find((t) => t.name === tableName)
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)

    const gateError = checkListReadGate({ c, app, table, userRole, userGroups, guard })
    if (gateError) return gateError

    const question = yield* readReaderQuestion(c, { app, tableName, session, userRole, userGroups })
    if (question instanceof Response) return question
    const { rows } = question
    const { aggregate, groupBy, interval, bins, ratio } = question

    // `?q=` narrows the figures exactly as it narrows the list's rows, and a
    // ratio side adds its conditions to that same filter.
    const search = buildSearchFilter({ c, app, tableName, userRole, userGroups, table })
    const requested = mergeFilters(question.filter.value, search)
    const build = (filter: FilterStructure) => buildListFilter(table, guard, undefined, filter)
    const finalFilter = build(requested)
    const sides = ratio && ratioFilters(build, requested, ratio)
    if (typeof finalFilter === 'string' || sides === 'empty') {
      // The row rule admits nothing: every figure is over no records.
      const answer = Effect.succeed(emptyAnswer(question))
      return yield* respondWith(c, answer, aggregateRecordsResponseSchema)
    }

    return yield* respondWith(
      c,
      withDispatchedRowCounts(c)(
        createAggregateRecordsProgram({
          session,
          tableName,
          app,
          userRole,
          userGroups,
          readerRows: rows,
          filter: finalFilter,
          includeDeleted: c.req.query('includeDeleted') === 'true',
          ...(aggregate ? { aggregate } : {}),
          ...(groupBy ? { groupBy } : {}),
          ...interval,
          ...bins,
          ...(sides ? { ratio: sides } : {}),
        })
      ),
      aggregateRecordsResponseSchema
    )
  })
