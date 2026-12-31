/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  resolveChartAggregateRead,
  resolveChartFieldContext,
  resolveKpiAggregateRead,
} from './resolve-chart-field-context'
import type { Tables } from '@/domain/models/app/tables'

const tables = [
  {
    id: 1,
    name: 'tasks',
    fields: [
      { id: 1, name: 'stage', type: 'single-select', options: ['todo', 'done'] },
      { id: 2, name: 'estimate', type: 'integer' },
    ],
    views: [{ id: 'open_tasks', name: 'Open tasks' }],
  },
] as unknown as Tables
const [table] = tables as unknown as [Tables[number]]

const kpi = (dataSource: Record<string, unknown>) =>
  ({ type: 'kpi', dataSource, kpiAggregate: { function: 'sum', field: 'estimate' } }) as never

const chart = (dataSource: Record<string, unknown>) =>
  ({
    type: 'chart',
    dataSource,
    chartType: 'bar',
    chartAggregate: { function: 'count', groupBy: 'stage' },
  }) as never

describe('which figures bound to a view come from an aggregate read', () => {
  test('a KPI reads the aggregate, of the table or of the view it is bound to', () => {
    expect(resolveKpiAggregateRead(tables, table, kpi({ table: 'tasks' }))).toBe(true)
    expect(
      resolveKpiAggregateRead(tables, table, kpi({ table: 'tasks', view: 'open_tasks' }))
    ).toBe(true)
  })

  test('a chart reads the aggregate bound to the table, and bound to a view (`?view=`)', () => {
    expect(resolveChartAggregateRead(tables, table, chart({ table: 'tasks' }))).toBe(true)
    expect(
      resolveChartAggregateRead(tables, table, chart({ table: 'tasks', view: 'open_tasks' }))
    ).toBe(true)
  })
})

const ratio = (dataSource: Record<string, unknown>) =>
  ({
    type: 'kpi',
    dataSource,
    kpiAggregate: {
      function: 'ratio',
      numerator: { filter: [{ field: 'stage', operator: 'eq', value: 'done' }] },
      denominator: { filter: [{ field: 'stage', operator: 'isNotEmpty' }] },
    },
  }) as never

describe('a ratio KPI reads the aggregate', () => {
  test('a ratio has no field and reads its counts, bound to the table or to a view', () => {
    expect(resolveKpiAggregateRead(tables, table, ratio({ table: 'tasks' }))).toBe(true)
    // Bound to a view, the two counts come from the view's own read.
    expect(
      resolveKpiAggregateRead(tables, table, ratio({ table: 'tasks', view: 'open_tasks' }))
    ).toBe(true)
  })
})

const groupedBy = (groupBy: string) =>
  ({
    type: 'chart',
    dataSource: { table: 'tasks' },
    chartType: 'bar',
    chartAggregate: { function: 'count', groupBy },
  }) as never

describe('a chart grouped by a number field orders its categories as numbers', () => {
  test('an integer grouping is numeric; a select grouping is not', () => {
    expect(resolveChartFieldContext(table, groupedBy('estimate'), tables).numericCategories).toBe(
      true
    )
    expect(
      resolveChartFieldContext(table, groupedBy('stage'), tables).numericCategories
    ).toBeUndefined()
  })
})
