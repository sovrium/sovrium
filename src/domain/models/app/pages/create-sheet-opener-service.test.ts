/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createSheetTables, opensNoRefusedCreateSheet } from './create-sheet-opener-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'shop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ id: 1, name: 'orders', fields: [], permissions: { create: ['editor'] } }],
} as unknown as App

const page = [
  { type: 'card', footer: [{ type: 'sheet', id: 'order', dataSource: { table: 'orders' } }] },
  { type: 'sheet', props: { id: 'line' }, dataSource: { table: 'orders' } },
  { type: 'sheet', id: 'help', children: ['How to order'] },
]

const opener = (component: string) => ({
  type: 'button',
  action: { action: 'openSheet', component },
})

const drawnFor = (role: string, node: unknown): boolean =>
  opensNoRefusedCreateSheet(node, createSheetTables(page), { app, session: { userId: 'u1', role } })

describe('createSheetTables', () => {
  test('finds each sheet bound to a table, at any depth, by either spelling of its id', () => {
    expect([...createSheetTables(page)]).toEqual([
      ['order', 'orders'],
      ['line', 'orders'],
    ])
  })
})

describe('opensNoRefusedCreateSheet', () => {
  test('follows the create grant of the table the sheet adds to', () => {
    expect(drawnFor('editor', opener('order'))).toBe(true)
    expect(drawnFor('member', opener('order'))).toBe(false)
    expect(drawnFor('member', opener('line'))).toBe(false)
  })

  test('leaves every other node alone', () => {
    const others = [opener('help'), opener('gone'), { type: 'button' }, 'Order', undefined]
    expect(others.map((node) => drawnFor('member', node))).toEqual(others.map(() => true))
  })
})
