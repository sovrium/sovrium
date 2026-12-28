/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The aggregate read — `GET /api/tables/:table/aggregate`.
 *
 * A KPI or a chart needs a FIGURE, not rows. This program answers the figures
 * over every record the filter matches, computed by the database, and nothing
 * else: no page, no records. It costs the same statements and reads the same
 * rows whatever the table holds — one aggregate row, and with `groupBy` one row
 * per group, never more than {@link MAX_AGGREGATE_GROUPS} of them.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { ValidationError } from '@/domain/errors'
import { MAX_AGGREGATE_GROUPS } from '@/domain/models/api/tables/aggregate'
import {
  answerOrderedAggregations,
  reshapeShortcutAggregations,
  type AggregateConfig,
  type AggregationOutput,
  type GroupPartition,
} from './aggregation-helpers'
import { readBinnedGroups, type BinnedGroup, type BinsAnswer } from './binned-record-groups'
import { lookupReadMasks, withReaderLinkConditions } from './lookup-read-masks'
import { orderedAnswerFor, readRecordGroups } from './record-groups'
import { filterToReaderRows, readerRowsOf, type ReaderRows } from './row-read-admission'
import { countRowsOnce } from './shared-plain-count'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  TableReadError,
  GroupInterval,
  LookupReadMask,
  QueryFilter,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { NotFoundError } from '@/domain/errors'
import type { App } from '@/domain/models/app'
import type { BinCut } from '@/domain/models/app/tables/aggregate-bins-service'

export interface AggregateRecordsConfig {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly app: App
  readonly userRole: string
  readonly userGroups?: readonly string[]
  readonly filter?: QueryFilter
  readonly includeDeleted?: boolean
  readonly aggregate?: AggregateConfig
  readonly groupBy?: string
  readonly interval?: GroupInterval
  /** Cut the number `groupBy` field into ranges instead of grouping by value. */
  readonly bins?: BinCut
  /**
   * A ratio's two sides, each the FULL filter of its count: the read's own
   * filter (row rule and search included) AND that side's conditions.
   */
  readonly ratio?: { readonly numerator?: QueryFilter; readonly denominator?: QueryFilter }
  /** The rows the reader may list, when the caller already read them. */
  readonly readerRows?: ReaderRows
}

/** A ratio's two counts and their quotient as a percentage, `null` over an empty denominator. */
export interface AggregateRatio {
  readonly numerator: number
  readonly denominator: number
  readonly percent: number | null
}

export interface AggregateRecordsAnswer {
  readonly aggregations: AggregationOutput
  readonly ratio?: AggregateRatio
  readonly groups?: readonly (GroupPartition | BinnedGroup)[]
  readonly bins?: BinsAnswer
}

/**
 * The figures asked for, always with the count: a widget that sums a column
 * still needs to know how many records it summed, and an empty request asks
 * for the count alone.
 */
const withCount = (
  aggregate: Readonly<AggregateConfig> | undefined
): Readonly<AggregateConfig> => ({
  ...aggregate,
  count: true,
})

/** How many records one filter matches, read exactly as the figures are. */
const countWhere = (config: AggregateRecordsConfig, filter: QueryFilter | undefined) =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const { app, tableName, session } = config
    const aggregate = withCount(undefined)
    const lookupMasks = yield* lookupReadMasks(
      app,
      tableName,
      { session, role: config.userRole, groups: config.userGroups ?? [] },
      { filter, aggregate: aggregate as Readonly<Record<string, unknown>> }
    )
    const computed = yield* repo.computeAggregations({
      session,
      tableName,
      filter,
      includeDeleted: config.includeDeleted,
      aggregate,
      lookupMasks,
    })
    return Number(computed.count ?? 0)
  })

/**
 * Both counts of a ratio, and `numerator ÷ denominator × 100` — `null` when
 * nothing is below the line; nothing when no ratio was asked.
 */
const readRatio = (config: AggregateRecordsConfig) =>
  Effect.gen(function* () {
    if (config.ratio === undefined) return {}
    const numerator = yield* countWhere(config, config.ratio.numerator)
    const denominator = yield* countWhere(config, config.ratio.denominator)
    const percent = denominator === 0 ? null : (numerator / denominator) * 100
    return { ratio: { numerator, denominator, percent } }
  })

/**
 * The read's filters — its own and each ratio side's — narrowed exactly as the
 * list narrows its rows: the related-text rules, then the rows the reader may
 * read. A reader who may read no row of the table is refused as on the list,
 * as a table that does not exist. So a figure only ever describes rows its
 * reader could list.
 */
const narrowToReaderRows = (config: AggregateRecordsConfig) =>
  Effect.gen(function* () {
    const reader = { session: config.session, role: config.userRole, groups: config.userGroups }
    const { admission } =
      config.readerRows ?? (yield* readerRowsOf(config.app, config.tableName, reader))
    const narrow = (filter: QueryFilter | undefined) =>
      withReaderLinkConditions({ app: config.app, filter }, reader).pipe(
        Effect.flatMap((ruled) => filterToReaderRows(ruled, admission))
      )
    const filter = yield* narrow(config.filter)
    if (config.ratio === undefined) return { ...config, filter }
    const ratio = {
      numerator: yield* narrow(config.ratio.numerator),
      denominator: yield* narrow(config.ratio.denominator),
    }
    return { ...config, filter, ratio }
  })

/**
 * The groups of a grouped read: one per value, per calendar bucket, or per
 * range of a binned number field. Wider than the cap is refused rather than
 * cut short: a chart missing its 501st category reads as a true chart.
 */
const readGroupsOf = (
  config: AggregateRecordsConfig & {
    readonly groupBy: string
    readonly aggregate: Readonly<AggregateConfig>
    readonly lookupMasks: readonly LookupReadMask[]
  }
) =>
  Effect.gen(function* () {
    const { app, tableName, filter, includeDeleted, lookupMasks, groupBy, aggregate } = config
    if (config.bins !== undefined) {
      const { session } = config
      const cut = config.bins
      const query = { session, app, tableName, filter, includeDeleted, lookupMasks, groupBy }
      return yield* readBinnedGroups({ ...query, aggregate, cut })
    }
    const { groups, overCap } = yield* readRecordGroups({
      app,
      tableName,
      filter,
      includeDeleted,
      lookupMasks,
      levels: [{ field: groupBy, ...(config.interval ? { interval: config.interval } : {}) }],
      aggregate,
      order: { kind: 'by-value' },
      maxGroups: MAX_AGGREGATE_GROUPS,
    })
    if (overCap) {
      return yield* Effect.fail(
        new ValidationError(
          `The grouping produces more than ${String(MAX_AGGREGATE_GROUPS)} groups; group by a field with fewer values or narrow the filter`
        )
      )
    }
    return { groups }
  })

export function createAggregateRecordsProgram(
  input: AggregateRecordsConfig
): Effect.Effect<
  AggregateRecordsAnswer,
  TableReadError | ValidationError | NotFoundError,
  TableRepository | AuthRepository | DataSourceRepository | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const [repo, config] = [yield* TableRepository, yield* narrowToReaderRows(input)]
    const { app, tableName, session, filter, includeDeleted, groupBy } = config
    const aggregate = withCount(config.aggregate)
    // A lookup the read steers on is evaluated as empty where its linked record
    // is hidden from this reader, exactly as on the list endpoint.
    const lookupMasks = yield* lookupReadMasks(
      app,
      tableName,
      { session, role: config.userRole, groups: config.userGroups ?? [] },
      { filter, aggregate: aggregate as Readonly<Record<string, unknown>>, groupBy }
    )
    // A plain count of the rows a grid of the same page plan counts is that grid's statement.
    // A table with computed columns: its figures are computed on its stored rows.
    const counted = {
      session,
      tableName,
      filter,
      includeDeleted,
      aggregate,
      lookupMasks,
      tables: app.tables,
    }
    const computed = yield* countRowsOnce(counted, repo.computeAggregations(counted))
    const raw = answerOrderedAggregations(computed, orderedAnswerFor(app, tableName))
    const aggregations = aggregate.shortcut ? reshapeShortcutAggregations(raw, aggregate) : raw
    const ratio = yield* readRatio(config)
    if (groupBy === undefined) return { aggregations, ...ratio }
    const grouped = yield* readGroupsOf({ ...config, groupBy, aggregate, lookupMasks })
    return { aggregations, ...ratio, ...grouped }
  }).pipe(Effect.withSpan('tables.create-aggregate-records-program'))
}
