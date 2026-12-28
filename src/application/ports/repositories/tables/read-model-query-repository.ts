/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { QueryFilterNode } from './query-filter'
import type { WithinOrganization } from '@/application/ports/services/organization-boundary'
import type { UncompilableFilterOperatorError } from '@/domain/errors/uncompilable-filter-operator-error'

/**
 * The read of a `query` read model, PLANNED for one reader: every table,
 * field, figure and condition already judged against her grants, so the
 * repository compiles exactly what it is handed and decides nothing.
 *
 * A row filter is the reader's row rule, the rows she was granted and the
 * declaration's own conditions, ANDed; the repository adds the live-row
 * condition (no soft-deleted row is ever read). Every value in a filter is
 * bound; every name is a declared field.
 */

/** The calendar period a date grouping cuts by. */
export type ReadModelBucket = 'day' | 'week' | 'month' | 'quarter' | 'year'

/** A figure: its column, its operation and the field it reads (none for `count`). */
export interface PlannedReadModelMetric {
  readonly name: string
  readonly op: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'p50' | 'p75' | 'p90' | 'p95' | 'p99'
  readonly field?: string
}

/** Linked records answered under one column of each base row. */
export interface PlannedReadModelInclude {
  readonly column: string
  readonly table: string
  /**
   * `to-one`: the base row's `column` holds the linked id; `to-many`: the
   * linked rows' `column` holds the base id; `many-to-many`: `linkTable` pairs
   * the base table's ids (`sourceTable`) with the linked table's.
   */
  readonly link:
    | { readonly kind: 'to-one' | 'to-many'; readonly column: string }
    | { readonly kind: 'many-to-many'; readonly linkTable: string; readonly sourceTable: string }
  readonly rows: QueryFilterNode | undefined
  /** The linked fields answered, or the figures over the linked rows; one of the two. */
  readonly fields?: readonly string[]
  readonly metrics?: readonly PlannedReadModelMetric[]
}

/** One rule of the answer's order, by a column of the answer. */
/**
 * The label of a link to one record the answer carries (`_display.<column>`):
 * `displayField` of the linked record of `table`, read only among `rows`, the
 * records the reader may read there.
 */
export interface PlannedReadModelLabel {
  readonly column: string
  readonly table: string
  readonly displayField: string
  readonly rows: QueryFilterNode | undefined
}

export interface PlannedReadModelSort {
  readonly column: string
  readonly direction: 'asc' | 'desc'
}

/** The planned read. */
export interface ReadModelQueryPlan {
  readonly table: string
  readonly rows: QueryFilterNode | undefined
  /** The base fields answered (ungrouped), or grouped beside the groups. */
  readonly fields: readonly string[]
  /**
   * The grouping keys. A date-time cut by a period names the zone its days
   * start in (`zone`, an IANA name); a date, which has no zone, names none.
   */
  readonly groups: readonly {
    readonly field: string
    readonly bucket?: ReadModelBucket
    readonly zone?: string
  }[]
  readonly computed: readonly { readonly name: string; readonly formula: string }[]
  /** The base table's fields, for the formula translation. */
  readonly baseFields: readonly { readonly name: string; readonly type: string }[]
  readonly includes: readonly PlannedReadModelInclude[]
  readonly metrics: readonly PlannedReadModelMetric[]
  readonly sort: readonly PlannedReadModelSort[]
  readonly limit: number
  readonly offset: number
  /** The declared limit: never more rows than this in all. */
  readonly cap?: number | undefined
  /** The answer's columns holding a link to one record: answered as the linked record's string id. */
  readonly links?: readonly string[]
  /** The links' labels the reader gets, as the records list gives them. */
  readonly labels?: readonly PlannedReadModelLabel[]
}

/** The rows of a page of the answer, and how many rows the whole answer holds. */
export interface ReadModelQueryAnswer {
  readonly rows: readonly Readonly<Record<string, unknown>>[]
  readonly total: number
}

export class ReadModelQueryError extends Data.TaggedError('ReadModelQueryError')<{
  readonly cause: unknown
}> {}

/** Runs a planned read model in a constant number of statements: its rows, then its total. */
export class ReadModelQueryRepository extends Context.Service<
  ReadModelQueryRepository,
  WithinOrganization<{
    readonly run: (
      plan: ReadModelQueryPlan
    ) => Effect.Effect<ReadModelQueryAnswer, ReadModelQueryError | UncompilableFilterOperatorError>
  }>
>()('ReadModelQueryRepository') {}
