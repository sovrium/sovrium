/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { recordViewForReader } from './record-view-for-reader'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

const table = {
  name: 'deals',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'stage', type: 'single-select', options: ['open', { value: 'risk_band' }] },
    { name: 'risk_band', type: 'single-select' },
    { name: 'close_on', type: 'date' },
    { name: 'amount', type: 'integer' },
  ],
} as unknown as Tables[number]

/** A member who reads every field but the risk band. */
const member: CallerTableView = {
  views: [],
  permissionMap: {
    table: { read: true, create: false, update: false, delete: false },
    fields: {
      name: { read: true, write: false },
      stage: { read: true, write: false },
      risk_band: { read: false, write: false },
      close_on: { read: true, write: false },
      amount: { read: true, write: false },
    },
  },
}

const forMember = (component: Record<string, unknown>) =>
  recordViewForReader(component as unknown as Component, table, member)

describe('recordViewForReader', () => {
  test('returns the component as written without a stamp', () => {
    const board = { type: 'kanban', kanbanGroupBy: { field: 'risk_band' } } as unknown as Component
    expect(recordViewForReader(board, table, undefined)).toBe(board)
  })

  test('draws a board ungrouped and uncoloured by a hidden field', () => {
    const board = forMember({
      type: 'kanban',
      dataSource: { table: 'deals', fields: ['name', 'risk_band'] },
      kanbanGroupBy: { field: 'risk_band', collapsed: ['Escalated to legal'] },
      swimlanes: { field: 'risk_band' },
      card: { colorField: 'risk_band', footer: [{ field: 'risk_band' }, { field: 'amount' }] },
    })
    expect(board).toEqual({
      type: 'kanban',
      dataSource: { table: 'deals', fields: ['name'] },
      kanbanGroupBy: {},
      drag: { enabled: false },
      card: { footer: [{ field: 'amount' }] },
    } as unknown as Component)
  })

  test('drops a column figure computed over a hidden field, keeping the columns', () => {
    for (const fn of ['sum', 'count'] as const) {
      expect(
        forMember({
          type: 'kanban',
          kanbanGroupBy: { field: 'stage', aggregate: { field: 'risk_band', function: fn } },
        })
      ).toEqual({ type: 'kanban', kanbanGroupBy: { field: 'stage' } } as unknown as Component)
    }
  })

  test('keeps a column figure computed over a readable field', () => {
    const board = {
      type: 'kanban',
      kanbanGroupBy: { field: 'stage', aggregate: { field: 'amount', function: 'sum' } },
    }
    expect(forMember(board)).toEqual(board as unknown as Component)
  })

  test('keeps a board laid out by readable fields as written', () => {
    const board = { type: 'kanban', kanbanGroupBy: { field: 'stage' } }
    expect(forMember(board)).toEqual(board as unknown as Component)
  })

  test('withholds a calendar whose date field is hidden, and uncolours one whose colour is', () => {
    expect(forMember({ type: 'event-calendar', dateField: 'risk_band' })).toBe('withheld')
    expect(
      forMember({ type: 'event-calendar', dateField: 'close_on', colorField: 'risk_band' })
    ).toEqual({ type: 'event-calendar', dateField: 'close_on' } as unknown as Component)
  })

  test('withholds a timeline whose start is hidden, and uncolours one whose colour is', () => {
    expect(forMember({ type: 'timeline', props: { startField: 'risk_band' } })).toBe('withheld')
    expect(
      forMember({ type: 'timeline', props: { startField: 'close_on', colorField: 'risk_band' } })
    ).toEqual({ type: 'timeline', props: { startField: 'close_on' } } as unknown as Component)
  })

  test('withholds a chart grouped by, or plotting, a hidden field', () => {
    const byRisk = { type: 'chart', xAxis: { field: 'risk_band' }, yAxis: { field: 'amount' } }
    const aggregate = {
      type: 'chart',
      chartAggregate: { function: 'sum', field: 'risk_band', groupBy: 'stage' },
    }
    expect(forMember(byRisk)).toBe('withheld')
    expect(forMember(aggregate)).toBe('withheld')
  })

  test('drops a hidden series from a chart, and withholds one left with none', () => {
    const series = {
      type: 'chart',
      xAxis: { field: 'stage' },
      series: [{ field: 'risk_band' }, { field: 'amount' }],
    }
    expect(forMember(series)).toEqual({
      ...series,
      series: [{ field: 'amount' }],
    } as unknown as Component)
    expect(forMember({ ...series, series: [{ field: 'risk_band' }] })).toBe('withheld')
  })
})

const ratio = (numerator: readonly object[], denominator: readonly object[]) => ({
  type: 'kpi',
  kpiAggregate: {
    function: 'ratio',
    numerator: { filter: numerator },
    denominator: { filter: denominator },
  },
})
const filtered = (type: string, filter: readonly object[]) => ({
  type,
  dataSource: { table: 'deals', filter },
  xAxis: { field: 'stage' },
})

describe('recordViewForReader: a condition on a field she may not read', () => {
  const open = { field: 'stage', operator: 'eq', value: 'open' }
  const closed = { field: 'risk_band', operator: 'eq', value: 'high' }
  test.each([
    ['a ratio by its numerator', ratio([open, closed], [open])],
    ['a ratio by its denominator', ratio([open], [open, closed])],
    ['a figure by its own filter', filtered('kpi', [open, closed])],
    ['a chart by its own filter', filtered('chart', [open, closed])],
    ['a condition on a part of the field', ratio([{ ...closed, field: 'risk_band.name' }], [open])],
  ])('withholds %s', (_what, component) => {
    expect(forMember(component)).toBe('withheld')
  })

  test('keeps a figure whose conditions she may read, whatever their texts spell', () => {
    for (const component of [
      ratio([open], [{ ...open, value: 'risk_band' }]),
      ratio([{ field: 'name', operator: 'neq', value: 'risk_band' }], [open]),
      ratio([{ field: 'name', operator: 'in', value: ['x', 'risk_band'] }], [open]),
      filtered('kpi', [open]),
      filtered('chart', [open]),
    ]) {
      expect(forMember(component)).toEqual(component as unknown as Component)
    }
  })

  test('leaves out a sparkline summed over, or drawn along, a hidden field', () => {
    const kpi = { type: 'kpi', kpiAggregate: { function: 'sum', field: 'amount' } }
    const drawn = (sparkline: object) => forMember({ ...kpi, sparkline })
    const kept = { field: 'amount', groupBy: 'close_on' }
    expect(drawn(kept)).toEqual({ ...kpi, sparkline: kept } as unknown as Component)
    expect(drawn({ ...kept, field: 'risk_band' })).toEqual(kpi as unknown as Component)
    expect(drawn({ ...kept, groupBy: 'risk_band' })).toEqual(kpi as unknown as Component)
  })

  test('leaves out a colour rule of a chart, never its condition alone', () => {
    const chart = { type: 'chart', xAxis: { field: 'stage' } }
    const byStage = { when: { field: 'stage', eq: 'open' }, tone: 'success' }
    const byRisk = { when: { field: 'risk_band', eq: 'high' }, tone: 'error' }
    expect(forMember({ ...chart, barColor: [byRisk, byStage] })).toEqual({
      ...chart,
      barColor: [byStage],
    } as unknown as Component)
    expect(forMember({ ...chart, barColor: [byRisk] })).toEqual(chart as unknown as Component)
  })

  test('counts a field she may read though the view leaves it out of its columns', () => {
    const viewed: Tables[number] = { ...table, views: [{ id: 'open', name: 'Open' }] }
    const narrowed = (component: object, answer: Partial<CallerTableView>) =>
      recordViewForReader(
        { ...component, dataSource: { table: 'deals', view: 'open' } } as unknown as Component,
        viewed,
        { ...member, boundView: { fields: ['name'] }, ...answer }
      )
    const kpi = ratio([open], [open])
    expect(narrowed(kpi, {})).not.toBe('withheld')
    expect(narrowed(kpi, { permissionMap: undefined })).toBe('withheld')
  })
})

describe('recordViewForReader: through a view, for a reader the table answers no map', () => {
  const viewed: Tables[number] = { ...table, views: [{ id: 'open', name: 'Open' }] }
  const throughView = (component: Record<string, unknown>, answer: Partial<CallerTableView>) =>
    recordViewForReader(
      { ...component, dataSource: { table: 'deals', view: 'open' } } as unknown as Component,
      viewed,
      { views: [], permissionMap: undefined, boundView: {}, ...answer }
    )
  const calendar = { type: 'event-calendar', dateField: 'close_on', colorField: 'risk_band' }

  test('keeps the dimensions the view serves her and drops the others', () => {
    expect(throughView(calendar, { viewFields: ['name', 'close_on'] })).toEqual({
      type: 'event-calendar',
      dateField: 'close_on',
      dataSource: { table: 'deals', view: 'open' },
    } as unknown as Component)
  })

  test.each(['eq', 'in', 'contains'])(
    'keeps a figure comparing (%s) a field she may read with a text spelled like a hidden one',
    (operator) => {
      const value = operator === 'in' ? ['x', 'risk_band'] : 'risk_band'
      const viewFields = ['name', 'stage']
      const kpi = (field: string) => ratio([{ field, operator, value }], [])
      const kept = throughView(kpi('name'), { viewFields })
      expect(kept).toMatchObject(kpi('name') as object)
      expect(throughView(kpi('risk_band'), { viewFields })).toBe('withheld')
      const told = throughView(kpi('name'), { permissionMap: member.permissionMap })
      expect(told).toMatchObject(kpi('name') as object)
    }
  )

  test('withholds a calendar when nothing says what she may read', () => {
    expect(throughView(calendar, {})).toBe('withheld')
  })
})
