/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readsPageRecord, withoutUnreadableComponents } from './unreadable-component-service'
import type { TableReader } from './component-read-plan-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'shop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      views: [
        { id: 'late', name: 'Late', permissions: { read: ['member'] } },
        { id: 'costs', name: 'Costs' },
      ],
      permissions: { read: ['admin'] },
    },
    {
      id: 2,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      views: [{ id: 'kept', name: 'Kept', permissions: { read: ['admin'] } }],
      permissions: { read: 'authenticated' },
    },
    {
      id: 3,
      name: 'plans',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: ['admin'], share: ['admin'] },
    },
  ],
} as unknown as App

const member = { session: { userId: 'u1', role: 'member' } }
const admin = { session: { userId: 'u2', role: 'admin', isUnrestricted: true } }
const visitor = { session: undefined }

const button = { type: 'button', content: 'Ship' }
const over = (type: string, dataSource: object, rest: object = {}) => ({
  type,
  dataSource,
  children: [button],
  ...rest,
})
const served = (node: object, reader: TableReader, on: App = app) =>
  withoutUnreadableComponents([node], on, reader)
const drawsButton = (node: object, reader: TableReader, on?: App): boolean =>
  JSON.stringify(served(node, reader, on)).includes('Ship')

describe('withoutUnreadableComponents', () => {
  test('a list over a table she may not read leaves with its button', () => {
    expect(served(over('list', { table: 'orders' }), member)).toEqual([])
    expect(drawsButton(over('list', { table: 'orders' }), admin)).toBe(true)
    expect(drawsButton(over('list', { table: 'notes' }), member)).toBe(true)
    expect(drawsButton(over('list', { table: 'notes' }), visitor)).toBe(false)
  })

  test('a grid keeps a bare frame, and a KPI its card and label', () => {
    const grid = over('table', { table: 'orders' }, { id: 'g', columns: [{ actions: [button] }] })
    expect(served(grid, member)).toEqual([{ type: 'table', id: 'g', props: undefined }])
    const kpi = over('kpi', { table: 'orders' }, { id: 'k', label: 'Open' })
    expect(served(kpi, member)).toEqual([{ type: 'kpi', id: 'k', label: 'Open' }])
  })

  test('a section keeps its own fields, and a form that adds keeps its button', () => {
    const section = over('container', { table: 'orders' }, { footer: [button] })
    expect(served(section, member)).toEqual([{ ...section, children: undefined }])
    const form = { type: 'form', action: { type: 'automation', name: 'refer' }, submit: button }
    expect(served({ ...form, dataSource: { table: 'orders' } }, member)).toMatchObject([form])
  })

  test('a form editing a record of a table she may not read leaves', () => {
    const action = { type: 'crud', operation: 'update', table: 'orders' }
    expect(served({ type: 'form', action, footer: [button] }, member)).toEqual([])
    expect(drawsButton({ type: 'form', action, footer: [button] }, admin)).toBe(true)
  })

  test('a component reading through a view follows the grant of the view', () => {
    expect(drawsButton(over('list', { table: 'orders', view: 'late' }), member)).toBe(true)
    expect(drawsButton(over('list', { table: 'orders', view: 'costs' }), member)).toBe(false)
    expect(drawsButton(over('list', { table: 'notes', view: 'kept' }), member)).toBe(false)
  })

  test('a binding naming no declared table is left alone', () => {
    expect(drawsButton(over('list', { table: 'system.users' }), member)).toBe(true)
  })

  test('in an app with no sign-in, a table that opens to nobody is withheld from a visitor', () => {
    const [orders, notes] = app.tables!
    const open = {
      name: 'shop',
      tables: [orders, { ...notes, permissions: { read: 'all' } }],
    } as unknown as App
    expect(drawsButton(over('list', { table: 'orders' }), visitor, open)).toBe(false)
    expect(drawsButton(over('list', { table: 'notes' }), visitor, open)).toBe(true)
  })
})

const through = (view: string) => ({ dataSource: { table: 'orders', mode: 'single', view } })

describe('withoutUnreadableComponents — lists of accounts', () => {
  const people = [
    { type: 'table', dataSource: { auth: 'members' }, columns: [{ actions: [button] }] },
  ]

  test('leaves the list and its row actions to an administrator', () => {
    expect(withoutUnreadableComponents(people, app, admin)).toEqual(people)
    expect(withoutUnreadableComponents(people, app, member)).toEqual([])
    expect(withoutUnreadableComponents(people, app, visitor)).toEqual([])
  })
})

describe('readsPageRecord', () => {
  test('a page about a record of a table she may not read is not hers', () => {
    const pages = [
      { collection: { table: 'orders' } },
      { dataSource: { table: 'orders', mode: 'single' } },
    ]
    expect(pages.map((page) => readsPageRecord(page, app, member))).toEqual([false, false])
    expect(pages.map((page) => readsPageRecord(page, app, admin))).toEqual([true, true])
  })

  test('a page read through a view follows the grant of the view', () => {
    expect(readsPageRecord(through('late'), app, member)).toBe(true)
    expect(readsPageRecord(through('costs'), app, member)).toBe(false)
  })

  test('a page about no record is always readable', () => {
    expect(readsPageRecord({}, app, visitor)).toBe(true)
    expect(readsPageRecord({ dataSource: { table: 'orders' } }, app, visitor)).toBe(true)
  })
})
