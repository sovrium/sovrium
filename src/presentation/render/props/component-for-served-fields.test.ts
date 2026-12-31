/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  componentForServedFields,
  servedTables,
  tablesDrawnFrom,
} from './component-for-served-fields'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

const tables = [
  {
    id: 1,
    name: 'staff',
    fields: [
      { id: 1, name: 'full_name', type: 'single-line-text' },
      { id: 2, name: 'team', type: 'single-select', options: ['ops', 'desk'] },
      { id: 3, name: 'office', type: 'geolocation' },
      { id: 4, name: 'grade', type: 'single-select', options: ['g7', 'g8'] },
      { id: 5, name: 'trips', type: 'integer' },
      { id: 6, name: 'home', type: 'geolocation' },
    ],
    views: [{ id: 'grouped', name: 'Grouped', groupBy: { field: 'grade' } }],
  },
  { id: 2, name: 'sites', fields: [{ id: 1, name: 'grade', type: 'single-line-text' }] },
] as unknown as Tables

const SERVED = ['full_name', 'team', 'office']
const dataSource = { table: 'staff', view: 'badges' }

/** `staff` with fields spelled like words a component is configured with. */
const wordy = {
  ...tables[0]!,
  fields: [
    ...tables[0]!.fields,
    { id: 7, name: 'status', type: 'single-line-text' },
    { id: 8, name: 'title', type: 'single-line-text' },
  ],
} as unknown as Tables[number]

/** `component` as a reader served the fields `SERVED` of `table` gets it. */
const builtOver = (
  table: Tables[number],
  component: object
): Record<string, unknown> | 'withheld' =>
  componentForServedFields({ dataSource, ...component } as unknown as Component, table, SERVED) as
    Record<string, unknown> | 'withheld'

/** The same over `staff` itself. */
const built = (component: object) => builtOver(tables[0]!, component)

const line = (content: string, more: object = {}) => ({ type: 'text', content, ...more })

/** A button opening the sheet `component` names. */
const opening = (component: string) => ({
  type: 'button',
  content: 'Open',
  action: { type: 'openSheet', component },
})

/** A row action deleting the record, asking `confirm` first. */
const step = (confirm: unknown, action: object = {}) => ({
  label: 'Drop',
  action: { type: 'crud', operation: 'delete', table: 'staff', ...action },
  confirm,
})

/** A row action deleting the record once its reader types `matchValue`. */
const typing = (matchValue: string) =>
  step({ message: 'Drop it?', input: { label: 'Type it', matchValue } })

/** A dialog whose reader types `confirmText` before she confirms. */
const dialog = (confirmText: string) => ({ type: 'alert-dialog', title: 'Sure?', confirmText })

/** A grid offering `actions` on each row. */
const asking = (actions: readonly object[]) =>
  built({ type: 'table', columns: [{ type: 'actions', actions }] })

describe('componentForServedFields', () => {
  test('a type nothing here knows names nothing outside the set, in a map nothing lists either', () => {
    const invented = {
      type: 'seating-plan',
      seatedBy: 'team',
      shadedBy: 'grade',
      tonePerField: { full_name: 'info', grade: 'error', trips: 'warning' },
      tonePerChoice: { ops: 'info', g7: 'error' },
      legend: [{ field: 'team' }, { field: 'grade' }],
    }
    expect(built(invented)).toEqual({
      dataSource,
      type: 'seating-plan',
      seatedBy: 'team',
      tonePerField: { full_name: 'info' },
      tonePerChoice: { ops: 'info' },
      legend: [{ field: 'team' }],
    })
  })

  test('a map of a setting nothing here knows names no field outside the set, spelled like a word of the configuration or not', () => {
    const widths = { default: 100, full_name: 60, status: 80, title: 40, grade: 20 }
    expect(builtOver(wordy, { type: 'seating-plan', widths })).toEqual({
      dataSource,
      type: 'seating-plan',
      widths: { default: 100, full_name: 60 },
    })
    const kinds = { type: 'grade', icon: 'star' }
    expect(builtOver(wordy, { type: 'seating-plan', seats: { full_name: kinds } })).toEqual({
      dataSource,
      type: 'seating-plan',
      seats: {},
    })
  })

  test('a list or a path of fields under a setting nothing here knows names none outside the set', () => {
    const compound = ['-grade', 'full_name,grade', 'full_name, grade', 'grade.name', 'grade desc']
    for (const order of [...compound, 'sum(grade)', '{grade}']) {
      expect(built({ type: 'seating-plan', order }), order).toEqual({
        dataSource,
        type: 'seating-plan',
      })
      const nested = { sorting: { by: order }, sortings: [order, 'full_name'] }
      expect(built({ type: 'seating-plan', ...nested }), order).toEqual({
        dataSource,
        type: 'seating-plan',
        sorting: {},
        sortings: ['full_name'],
      })
    }
    const read = { order: '-full_name', path: 'team.name', hint: 'Every grade has its trips' }
    expect(built({ type: 'seating-plan', ...read })).toMatchObject(read)
  })

  test('a kind, a token or an id reading a field outside the set is not served as written', () => {
    const read = '$record.grade'
    const words = { variant: read, icon: `i-${read}`, id: read, format: read }
    const inner = { type: 'badge', text: 'Seat' }
    expect(built({ type: 'gallery', galleryCard: { children: [{ ...inner, ...words }] } })).toEqual(
      {
        dataSource,
        type: 'gallery',
        galleryCard: { children: [inner] },
      }
    )
    expect(built({ type: 'kpi', icon: read, series: [{ field: 'team', icon: read }] })).toEqual({
      dataSource,
      type: 'kpi',
      series: [{ field: 'team' }],
    })
    const kept = { ...inner, variant: '$record.team', icon: 'grade' }
    expect(built({ type: 'gallery', galleryCard: { children: [kept] } })).toMatchObject({
      galleryCard: { children: [kept] },
    })
  })

  test('a button whose action acts on what a field outside the set names goes with it', () => {
    const children = [opening('$record.grade'), opening('seat-sheet')]
    expect(built({ type: 'gallery', galleryCard: { children } })).toMatchObject({
      galleryCard: { children: [children[1]] },
    })
  })

  test('a question asked before an action keeps its words, a field outside the set printing nothing', () => {
    const written = {
      title: 'grade',
      message: 'Drop $record.grade of $record.full_name?',
      confirmLabel: 'trips',
      input: { label: 'home', matchValue: '$record.full_name' },
    }
    const confirmMessage = '$record.trips'
    expect(
      asking([step(written), step('$record.grade'), step(true, { confirm: true, confirmMessage })])
    ).toMatchObject({
      columns: [
        {
          actions: [
            step({ ...written, message: 'Drop  of $record.full_name?' }),
            step(''),
            step(true, { confirm: true, confirmMessage: '' }),
          ],
        },
      ],
    })
  })

  test('a step unlocked by typing the value of a field outside the set is left out', () => {
    const kept = [typing('$record.full_name'), typing('grade'), typing('$session.email')]
    expect(asking([typing('$record.grade'), ...kept, typing('no $record.trips')])).toMatchObject({
      columns: [{ actions: kept }],
    })
    const children = [dialog('$record.grade'), dialog('$record.team'), dialog('trips')]
    expect(built({ type: 'gallery', galleryCard: { children } })).toMatchObject({
      galleryCard: { children: [children[1], children[2]] },
    })
  })

  test('a part gated by role, by page address or by session stays, whatever field is spelled like it', () => {
    const gates = [
      { roles: ['admin', 'grade'] },
      { query: { name: 'grade', eq: 'trips' } },
      { query: { name: 'tab', in: ['grade', 'home'] } },
      { condition: { field: '$user.role', operator: 'eq', value: 'grade' } },
    ]
    const children = gates.map((visibility) => line('For some', { visibility }))
    const card = { type: 'gallery', galleryCard: { children } }
    expect(built(card)).toEqual({ dataSource, ...card })
    const tested = line('For some', {
      visibility: { roles: ['admin'], record: { field: 'grade' } },
    })
    const reading = line('For some', { visibility: { query: { name: 'q', eq: '$record.grade' } } })
    expect(built({ type: 'gallery', galleryCard: { children: [tested, reading] } })).toMatchObject({
      galleryCard: { children: [] },
    })
  })

  for (const [what, part] of Object.entries({
    'the classes of a part': (word: string) => ({
      type: 'card',
      classes: { parts: { root: `${word}-200`, grade: word } },
    }),
    'a class name': (word: string) => ({ type: 'card', className: word }),
    'an icon': (word: string) => ({ type: 'icon', props: { name: word, size: 16 } }),
    'the icon of an empty state': (word: string) => ({ type: 'empty', emptyIcon: word }),
    'an aria attribute': (word: string) => ({ type: 'card', props: { 'aria-label': word } }),
    'a data attribute': (word: string) => ({ type: 'card', props: { 'data-testid': `${word}-a` } }),
  })) {
    test(`${what} stays though it spells a field outside the set, and reads none`, () => {
      const served = (word: string) =>
        built({ type: 'gallery', galleryCard: { children: [part(word)] } })
      expect(served('grade')).toMatchObject({ galleryCard: { children: [part('grade')] } })
      expect(JSON.stringify(served('$record.grade'))).not.toContain('$record.grade')
      expect(JSON.stringify(served('$record.team'))).toContain('$record.team')
    })
  }

  test('a part shown under a condition on a field outside the set goes with it', () => {
    const card = [
      line('$record.full_name'),
      line('Travels', { visibility: { record: { field: 'trips', gt: 0 } } }),
      line('In operations', { visibility: { record: { field: 'team', eq: 'ops' } } }),
    ]
    expect(built({ type: 'gallery', galleryCard: { children: card } })).toMatchObject({
      galleryCard: { children: [card[0], card[2]] },
    })
  })

  test('an automation of a board testing a field outside the set goes with it', () => {
    const [kept, dropped] = ['team', 'trips'].map((field) => ({
      when: { field, value: 'ops' },
      action: { type: 'navigate', path: '/x' },
    }))
    const board = { type: 'kanban', kanbanGroupBy: { field: 'team' } }
    expect(built({ ...board, drag: { onDrop: [kept, dropped] } })).toMatchObject({
      drag: { onDrop: [kept] },
    })
  })

  test('a sentence, a title and a label keep the words their author wrote', () => {
    const written = { type: 'gallery', title: 'grade', galleryCard: { children: [line('trips')] } }
    expect(built(written)).toEqual({ dataSource, ...written })
  })

  test('a component is shown under its own condition, whatever its rows hold', () => {
    const visibility = { record: { field: 'grade', eq: 'g7' } }
    expect(built({ type: 'list', visibility })).toMatchObject({ visibility })
  })

  test('a nested component with a binding of its own is left to its own answer', () => {
    const nested = { type: 'table', dataSource: { table: 'sites' }, columns: [{ field: 'grade' }] }
    expect(built({ type: 'gallery', children: [nested] })).toMatchObject({ children: [nested] })
  })

  test('its records are asked for the served fields alone', () => {
    const asking = (readFields: string) => ({
      type: 'list',
      dataSource: { ...dataSource, readFields },
    })
    expect(built(asking('full_name,grade'))).toEqual(asking('full_name'))
    expect(built(asking('grade'))).toEqual({ type: 'list', dataSource })
  })

  test('a map or a tree placed by a field outside the set is withheld', () => {
    expect(built({ type: 'map', locationField: 'home' })).toBe('withheld')
    expect(built({ type: 'tree', parentField: 'trips' })).toBe('withheld')
    expect(built({ type: 'map', locationField: 'office', colorField: 'grade' })).toEqual({
      dataSource,
      type: 'map',
      locationField: 'office',
    })
  })
})

describe('servedTables', () => {
  test('reduces the named table to the set, its views with it, and no other', () => {
    const [staff, sites] = servedTables(tables, 'staff', SERVED)
    expect(staff?.fields.map(({ name }) => name)).toEqual(SERVED)
    expect(JSON.stringify(staff)).not.toContain('grade')
    expect(sites).toBe(tables[1]!)
  })
})

const stamped = (answer: object) =>
  ({ type: 'table', dataSource, props: { _callerTable: answer } }) as unknown as Component

describe('tablesDrawnFrom', () => {
  test('a component served some fields by a view is drawn from those alone', () => {
    const drawn = tablesDrawnFrom(stamped({ views: [], viewFields: SERVED }), tables)
    expect(drawn?.[0]?.fields).toHaveLength(SERVED.length)
  })

  test('any other component is drawn from the tables as declared', () => {
    expect(tablesDrawnFrom(stamped({ views: [] }), tables)).toBe(tables)
    expect(tablesDrawnFrom({ type: 'text' } as unknown as Component, tables)).toBe(tables)
  })
})
