/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The groups of a binned aggregate read: a number field cut into ranges.
 *
 * Bins are a grouping of the aggregate read, not a read of their own: the
 * database answers one row per range holding a value, in the read's own
 * grouped statement ({@link readRecordGroups}), and this fills the ranges
 * between them at 0 and names each by its lower bound. A cut by count first
 * asks the database for the field's smallest and largest value (one
 * statement), the read's only other cost.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { ValidationError } from '@/domain/errors'
import { MAX_AGGREGATE_GROUPS } from '@/domain/models/api/tables/aggregate'
import {
  binIndexRange,
  binLowerBound,
  binName,
  countBinPlan,
  widthBinPlan,
  type BinCut,
  type BinPlan,
} from '@/domain/models/app/tables/aggregate-bins-service'
import { emptyAggregations, type AggregateConfig, type GroupPartition } from './aggregation-helpers'
import { readRecordGroups } from './record-groups'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type {
  GroupLevel,
  LookupReadMask,
  QueryFilter,
  TableReadError,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** A group of a binned read: a range named by its lower bound, or the records without a value. */
export type BinnedGroup = Omit<GroupPartition, 'name'> & { readonly name: string | null }

/** How a binned read describes its cut on the wire. */
export interface BinsAnswer {
  readonly start: number | null
  readonly width: number | null
  readonly count: number
}

/** The indices a cut answered, first to last. */
type BinRange = { readonly first: number; readonly last: number }

export interface BinnedGroupsQuery {
  readonly session: Readonly<UserSession>
  readonly app: App
  readonly tableName: string
  readonly filter?: QueryFilter
  readonly includeDeleted?: boolean
  readonly lookupMasks?: readonly LookupReadMask[]
  readonly groupBy: string
  readonly aggregate: Readonly<AggregateConfig>
  readonly cut: BinCut
}

/**
 * A cut as the wire describes it: over no value `start` and `width` are
 * `null`, `width` keeping its value when it was given.
 */
const binsAnswerOf = (
  plan: BinPlan | undefined,
  range: BinRange | undefined,
  cut: BinCut
): BinsAnswer =>
  plan === undefined || range === undefined
    ? { start: null, width: 'width' in cut ? cut.width : null, count: 0 }
    : {
        start: binLowerBound(plan, range.first),
        width: plan.width,
        count: range.last - range.first + 1,
      }

/** The plan of a cut by count, from the field's extent; `undefined` over no value. */
const countPlanOf = (query: BinnedGroupsQuery, count: number) =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const extent = yield* repo.computeAggregations({
      session: query.session,
      tableName: query.tableName,
      filter: query.filter,
      includeDeleted: query.includeDeleted,
      aggregate: { min: [query.groupBy], max: [query.groupBy] },
      lookupMasks: query.lookupMasks,
    })
    const min = Number(extent.min?.[query.groupBy] ?? Number.NaN)
    const max = Number(extent.max?.[query.groupBy] ?? Number.NaN)
    return Number.isFinite(min) && Number.isFinite(max) ? countBinPlan(count, min, max) : undefined
  })

/** The refusal of a cut answering more groups than one read may; `groups` when it is known. */
const tooManyGroups = (groups?: number) =>
  new ValidationError(
    `The bins produce ${groups === undefined ? `more than ${String(MAX_AGGREGATE_GROUPS)}` : String(groups)} groups, and one aggregate read answers at most ${String(MAX_AGGREGATE_GROUPS)}; widen binWidth or narrow the filter`
  )

/** The grouping level of a cut. Over no value there is no range, but the empties still group. */
const binLevelOf = (field: string, plan: BinPlan | undefined): GroupLevel => {
  const bin = plan ?? widthBinPlan(1)
  return {
    field,
    bin: {
      origin: bin.origin,
      divisor: bin.divisor,
      ...(bin.lastIndex === undefined ? {} : { lastIndex: bin.lastIndex }),
    },
  }
}

/** Every range from the first to the last, an empty one at 0. */
const fillRanges = (
  plan: BinPlan,
  range: BinRange,
  held: readonly GroupPartition[],
  aggregate: Readonly<AggregateConfig>
): readonly BinnedGroup[] => {
  const byIndex = new Map(held.map((group) => [Number(group.name), group] as const))
  return Array.from({ length: range.last - range.first + 1 }, (_, offset) => {
    const index = range.first + offset
    const name = binName(binLowerBound(plan, index))
    const group = byIndex.get(index)
    return group === undefined
      ? { name, path: [name], count: 0, aggregations: emptyAggregations(aggregate) }
      : { ...group, name, path: [name] }
  })
}

/**
 * The database's groups as the read answers them: the ranges filled, then the
 * group without a value (named `null`), or how many groups a cut past the cap answers.
 */
const answerRanges = (
  query: BinnedGroupsQuery,
  plan: BinPlan | undefined,
  groups: readonly GroupPartition[]
):
  | { readonly groups: readonly BinnedGroup[]; readonly bins: BinsAnswer }
  | { readonly refusedAt: number } => {
  const held = groups.filter((group) => group.name !== '')
  const unnamed = groups
    .filter((group) => group.name === '')
    .map((group) => ({ ...group, name: null }))
  const range =
    plan &&
    binIndexRange(
      plan,
      held.map((group) => Number(group.name))
    )
  const answered = (range ? range.last - range.first + 1 : 0) + unnamed.length
  if (answered > MAX_AGGREGATE_GROUPS) return { refusedAt: answered }
  const ranges = plan && range ? fillRanges(plan, range, held, query.aggregate) : []
  return { groups: [...ranges, ...unnamed], bins: binsAnswerOf(plan, range, query.cut) }
}

/**
 * The ranges of a binned read and how it cut the field. More than
 * {@link MAX_AGGREGATE_GROUPS} groups — the ranges plus the group without a
 * value — is refused rather than cut short.
 */
export const readBinnedGroups = (
  query: BinnedGroupsQuery
): Effect.Effect<
  { readonly groups: readonly BinnedGroup[]; readonly bins: BinsAnswer },
  TableReadError | ValidationError,
  TableRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { cut } = query
    const plan = 'width' in cut ? widthBinPlan(cut.width) : yield* countPlanOf(query, cut.count)
    const { groups, overCap } = yield* readRecordGroups({
      app: query.app,
      tableName: query.tableName,
      filter: query.filter,
      includeDeleted: query.includeDeleted,
      lookupMasks: query.lookupMasks,
      levels: [binLevelOf(query.groupBy, plan)],
      aggregate: query.aggregate,
      order: { kind: 'by-value' },
      maxGroups: MAX_AGGREGATE_GROUPS,
    })
    if (overCap) return yield* Effect.fail(tooManyGroups())
    const answer = answerRanges(query, plan, groups)
    return 'refusedAt' in answer ? yield* Effect.fail(tooManyGroups(answer.refusedAt)) : answer
  }).pipe(Effect.withSpan('tables.read-binned-groups'))
