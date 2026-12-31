/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { detailUsesIn } from './edit-operation-detail-uses-service'

const ORDERS = {
  name: 'orders',
  fields: [
    { name: 'price', type: 'decimal' },
    { name: 'gift_note', type: 'single-line-text' },
  ],
}

const uses = (rest: Readonly<Record<string, unknown>>, field = 'price', orders: object = ORDERS) =>
  detailUsesIn({ tables: [orders], ...rest }, { table: 'orders', field })

const shown = (component: Readonly<Record<string, unknown>>) => ({
  pages: [{ name: 'orders', components: [{ dataSource: { table: 'orders' }, ...component }] }],
})

const neededByForm = (form: object): number =>
  uses({ forms: [{ name: 'f', submitTo: { table: 'orders' }, ...form }] }).needed.length

const leavingRules = (permissions: object) => uses({}, 'price', { ...ORDERS, permissions }).listed

const run = (trigger: object, ...actions: readonly object[]) =>
  uses({ automations: [{ name: 'tidy', trigger, actions }] })

const neededByRun = (trigger: object, ...actions: readonly object[]): number =>
  run(trigger, ...actions).needed.length

const ON_ORDERS = { type: 'record', table: 'orders' }

const write = (table: string, data: object) => ({ type: 'record', props: { table, data } })

const AT = ['pages', 0, 'components', 0]

describe('detailUsesIn', () => {
  test('a detail named nowhere has no use, its own definition is none', () => {
    expect(uses({})).toEqual({ listed: [], needed: [] })
    expect(detailUsesIn('text', { table: 'orders', field: 'price' }).needed).toEqual([])
  })

  test.each([
    ['a column', { columns: [{ field: 'total' }, { field: 'price' }] }, ['columns', 1]],
    [
      'a line of a record',
      { recordFields: [{ name: 'price' }, { name: 'x' }] },
      ['recordFields', 0],
    ],
    [
      'a quoted line',
      {
        items: [
          { term: 'A', field: 'x' },
          { term: 'B', detail: '$record.price' },
        ],
      },
      ['items', 1],
    ],
    [
      'a question of a form',
      { action: { type: 'crud', table: 'orders' }, fields: [{ field: 'x' }, { field: 'price' }] },
      ['fields', 1],
    ],
    [
      'a value a button writes',
      { action: { type: 'crud', table: 'orders', data: { state: 'Done', price: 1 } } },
      ['action', 'data', 'price'],
    ],
  ])('%s is listed', (_, component, place) => {
    expect(uses(shown(component))).toEqual({ listed: [[...AT, ...place]], needed: [] })
  })

  test.each([
    ['a filter', { dataSource: { table: 'orders', filter: [{ field: 'price', gt: 1 }] } }],
    ['the order of a list', { dataSource: { table: 'orders', sort: [{ field: 'price' }] } }],
    ['what is shown when', { visibility: { record: { field: 'price', isNotEmpty: true } } }],
    ['a sentence quoting it', { content: 'It costs $record.price euros' }],
    ['a grouping', { groupBy: 'price' }],
    ['the only column', { columns: [{ field: 'price' }] }],
    ['the only value written', { action: { table: 'orders', data: { price: 1 } } }],
  ])('%s needs it', (_, component) => {
    const found = uses(shown(component))
    expect(found.needed).toHaveLength(1)
    expect(found.listed).toEqual([])
  })

  test('the same name in another kind of thing, or a longer one, is not the detail', () => {
    const page = {
      dataSource: { table: 'clients' },
      columns: [{ field: 'price' }],
      visibility: { record: { field: 'price' } },
      content: '$record.price',
    }
    expect(uses(shown(page))).toEqual({ listed: [], needed: [] })
    expect(uses(shown({ content: '$record.price_paid', label: 'price' })).needed).toEqual([])
  })

  test('a formula, a rule and a rollup of a linked kind of thing need it', () => {
    const orders = {
      ...ORDERS,
      fields: [...ORDERS.fields, { name: 'total', type: 'formula', formula: 'price * 2' }],
      constraints: [{ name: 'c', check: 'price >= 0' }],
    }
    const clients = {
      name: 'clients',
      fields: [
        { name: 'orders', type: 'relationship', relatedTable: 'orders' },
        { name: 'owed', type: 'rollup', relationshipField: 'orders', relatedField: 'price' },
        { name: 'price', type: 'decimal' },
      ],
    }
    const found = detailUsesIn({ tables: [orders, clients] }, { table: 'orders', field: 'price' })
    expect(found.needed).toEqual([
      ['tables', 0, 'fields', 2, 'formula'],
      ['tables', 0, 'constraints', 0, 'check'],
      ['tables', 1, 'fields', 1, 'relatedField'],
    ])
    // The detail of the clients called the same is theirs: nothing reads it.
    expect(
      detailUsesIn({ tables: [orders, clients] }, { table: 'clients', field: 'price' }).needed
    ).toEqual([])
  })

  test('a booking, a mapping of answers and what fills a form beforehand need it', () => {
    expect(
      neededByForm({ fields: [{ kind: 'appointment', bind: { start: 'at', seat: 'price' } }] })
    ).toBe(1)
    expect(neededByForm({ submitTo: { table: 'orders', mapping: { cost: 'price' } } })).toBe(1)
    const prefetch = { record: { table: 'orders', fields: { cost: 'price' } } }
    expect(neededByForm({ submitTo: { table: 'clients' }, prefetch })).toBe(1)
  })

  test('its rule leaves, and the permissions with it when they held nothing else', () => {
    const rule = { field: 'price', read: ['admin'] }
    expect(leavingRules({ fields: [{ field: 'x' }, rule] })).toEqual([
      ['tables', 0, 'permissions', 'fields', 1],
    ])
    expect(leavingRules({ read: 'all', fields: [rule] })).toEqual([
      ['tables', 0, 'permissions', 'fields'],
    ])
    expect(leavingRules({ fields: [rule] })).toEqual([['tables', 0, 'permissions']])
  })

  test('a kind of thing in a file of its own is read alone', () => {
    const own = { ...ORDERS, views: [{ name: 'Dear', groupBy: { field: 'price' } }] }
    expect(detailUsesIn(own, { table: 'orders', field: 'price' }).needed).toEqual([
      ['views', 0, 'groupBy', 'field'],
    ])
  })
})

describe('detailUsesIn, in an automation', () => {
  test('a value it writes and a detail it watches beside another are listed', () => {
    const found = run(
      { ...ON_ORDERS, watchFields: ['x', 'price'] },
      write('orders', { price: 1, x: 2 })
    )
    expect(found).toEqual({
      listed: [
        ['automations', 0, 'trigger', 'watchFields', 1],
        ['automations', 0, 'actions', 0, 'props', 'data', 'price'],
      ],
      needed: [],
    })
  })

  test('watching or writing nothing else, its condition, its words and its code need it', () => {
    expect(neededByRun({ ...ON_ORDERS, watchFields: ['price'] })).toBe(1)
    expect(neededByRun(ON_ORDERS, write('orders', { price: 1 }))).toBe(1)
    for (const field of ['price', '{{trigger.data.record.price}}'])
      expect(neededByRun({ ...ON_ORDERS, condition: { conditions: [{ field }] } })).toBe(1)
    expect(
      neededByRun(ON_ORDERS, write('clients', { owed: '{{trigger.data.record.price}}' }))
    ).toBe(1)
    expect(
      neededByRun(ON_ORDERS, { type: 'code', props: { code: 'return record.price * 2' } })
    ).toBe(1)
  })

  test('the record of another kind of thing it starts from is not the detail', () => {
    const other = { type: 'record', table: 'clients' }
    const text = '{{trigger.data.record.price}}'
    expect(run(other, write('orders', { x: text })).needed).toEqual([])
    expect(run(other, write('orders', { x: '{{steps.read.price}}' })).needed).toHaveLength(1)
    expect(run(other, write('clients', { price: 1 }))).toEqual({ listed: [], needed: [] })
  })
})
