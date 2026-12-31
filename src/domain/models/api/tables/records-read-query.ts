/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type {
  DataTableColumn,
  DataTablePagination,
  DataTableSummaryItem,
} from '@/domain/models/app/pages/components/component-types/data/table/schema'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'

/**
 * The query parameters a page's readers send to the records and aggregate
 * routes, written ONCE for the two sides that must agree on them: the island
 * that reads after mount, and the server's page data plan that answers the same
 * question before the page leaves (`domain/models/app/pages/data-plan/`). A
 * parameter written differently on one side is a different key, and the island
 * then reads again what the page already carries.
 */

/** The records API's operator for each operator a binding's filter writes. */
const API_OPERATOR: Readonly<Record<string, string>> = {
  eq: 'equals',
  neq: 'notEquals',
  gt: 'greaterThan',
  lt: 'lessThan',
  gte: 'greaterThanOrEqual',
  lte: 'lessThanOrEqual',
  contains: 'contains',
}

/** A list value turns an equality into a membership test (grids only). */
const LIST_API_OPERATOR: Readonly<Record<string, string>> = { eq: 'in', neq: 'notIn' }

/** A grid's filter conditions, in the records API's vocabulary. */
export function toApiConditions(
  filters: readonly DataFilter[] | undefined
): readonly Readonly<Record<string, unknown>>[] {
  if (!filters || filters.length === 0) return []
  return filters.map((f) => ({
    field: f.field,
    operator:
      (Array.isArray(f.value) ? LIST_API_OPERATOR[f.operator] : undefined) ??
      API_OPERATOR[f.operator] ??
      f.operator,
    value: f.value,
  }))
}

/** A grid's `?filter=`, or `undefined` when its binding filters nothing. */
export function gridFilterParam(filters: readonly DataFilter[] | undefined): string | undefined {
  const conditions = toApiConditions(filters)
  return conditions.length === 0 ? undefined : JSON.stringify({ and: conditions })
}

/** A figure's (KPI, chart) `?filter=`: the same conditions, without the list form. */
export function figureFilterParam(filters: readonly DataFilter[] | undefined): string | undefined {
  if (!filters || filters.length === 0) return undefined
  const conditions = filters.map((f) => ({
    field: f.field,
    operator: API_OPERATOR[f.operator] ?? f.operator,
    value: f.value,
  }))
  return JSON.stringify({ and: conditions })
}

/** A binding's `?sort=`, or `undefined` when it sorts nothing. */
export function sortParam(sort: readonly DataSort[] | undefined): string | undefined {
  if (!sort || sort.length === 0) return undefined
  return sort.map((s) => `${s.field}:${s.direction}`).join(',')
}

/** The rows a grid shows on its first page when nothing sizes it. */
export const DEFAULT_GRID_PAGE_SIZE = 25

/** A grid's first page size: its page size, never more than its binding's `limit`. */
export function cappedPageSize(limit: number | undefined, pageSize: number | undefined): number {
  const size = pageSize ?? DEFAULT_GRID_PAGE_SIZE
  return limit === undefined ? size : Math.min(limit, size)
}

/**
 * A grid's pagination: its own, over the page size its binding declares; a
 * grid on a table binding pages by default, one on a system source only when
 * it says so.
 */
export function gridPagination(
  pagination: DataTablePagination | undefined,
  dataSource: {
    readonly system?: unknown
    readonly pagination?: { readonly pageSize?: number }
  }
): DataTablePagination | undefined {
  const bindingSize = dataSource.pagination?.pageSize
  const sized = bindingSize === undefined ? {} : { pageSize: bindingSize }
  if (pagination !== undefined) return { ...sized, ...pagination }
  return dataSource.system === undefined ? sized : undefined
}

/** The figure an aggregate read asks for: none for a count, else `<field>:<function>`. */
export const figureAggregateParam = (aggregate: {
  readonly function: string
  readonly field?: string | undefined
}): string | undefined =>
  aggregate.function === 'count' || aggregate.field === undefined
    ? undefined
    : `${aggregate.field}:${aggregate.function}`

/** The numeric figures a grid's summary footer asks the records route for. */
const SUMMARY_NUMERIC_FUNCTIONS = ['sum', 'avg', 'min', 'max'] as const

/**
 * A grid's `?aggregate=` for its summary footer, or `undefined` when it declares
 * none. The JSON form, never the `field:op` shortcut, which flattens a single
 * field's answer to a scalar and would give the footer two answer shapes.
 */
export const summaryAggregateParam = (
  summary: readonly DataTableSummaryItem[] | undefined
): string | undefined => {
  if (!summary || summary.length === 0) return undefined
  const fieldsFor = (fn: string): readonly string[] => [
    ...new Set(summary.filter((item) => item.function === fn).map((item) => item.field)),
  ]
  const numeric = Object.fromEntries(
    SUMMARY_NUMERIC_FUNCTIONS.map((fn) => [fn, fieldsFor(fn)] as const).filter(
      ([, fields]) => fields.length > 0
    )
  )
  const wantsCount = summary.some((item) => item.function === 'count')
  if (!wantsCount && Object.keys(numeric).length === 0) return undefined
  return JSON.stringify({ ...(wantsCount ? { count: true } : {}), ...numeric })
}

/**
 * A grid's `?labels=`: `field:relatedField` for every column naming the field of
 * the related table it shows, or `undefined` when none does.
 */
export function labelsParam(columns: readonly DataTableColumn[] | undefined): string | undefined {
  const pairs = (columns ?? []).flatMap((column) =>
    'field' in column && typeof column.displayField === 'string' && column.displayField !== ''
      ? [`${column.field}:${column.displayField}`]
      : []
  )
  return pairs.length === 0 ? undefined : pairs.join(',')
}
