/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  componentRenderPlan,
  plannedTableOf,
  readsSharedRecords,
  withReadableCards,
} from './component-read-plan-service'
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

const allowed = (type: string, table: string, reader: typeof member | typeof admin) =>
  componentRenderPlan(
    { type, dataSource: { table } },
    { ...reader, app, matchedTable: plannedTableOf(app, table) }
  )?.allowed

describe('componentRenderPlan', () => {
  test('follows the read grant of the table', () => {
    expect(allowed('list', 'orders', member)).toBe(false)
    expect(allowed('list', 'orders', admin)).toBe(true)
    expect(allowed('list', 'notes', member)).toBe(true)
  })

  test('opens a grid over records shared one by one, and nothing else over them', () => {
    expect(readsSharedRecords({ type: 'table' }, plannedTableOf(app, 'plans'))).toBe(true)
    expect(allowed('table', 'plans', member)).toBe(true)
    expect(allowed('list', 'plans', member)).toBe(false)
  })

  test('a table password opens its table to the visitor who typed it', () => {
    const closed = {
      name: 'shop',
      tables: [{ id: 1, name: 'rates', fields: [], permissions: { readPassword: '$env.RATES' } }],
    } as unknown as App
    const plan = (unlockedReadPasswords?: ReadonlySet<string>) =>
      componentRenderPlan(
        { type: 'list' },
        {
          app: closed,
          session: undefined,
          matchedTable: plannedTableOf(closed, 'rates'),
          unlockedReadPasswords,
        }
      )?.allowed
    expect(plan()).toBe(false)
    expect(plan(new Set(['$env.RATES']))).toBe(true)
  })
})

describe('withReadableCards', () => {
  const gallery = {
    type: 'gallery',
    dataSource: { table: 'notes' },
    galleryCard: {
      children: [
        { type: 'text', content: 'Kept' },
        { type: 'box', children: [{ type: 'avatar', dataSource: { table: 'orders' } }] },
        { type: 'graph', dataSource: { nodes: [{ table: 'orders' }] } },
      ],
    },
  }

  test('drops from a card what names a table its reader may not read', () => {
    expect(withReadableCards(gallery, app, member).galleryCard.children).toEqual([
      { type: 'text', content: 'Kept' },
      { type: 'box', children: [] },
    ])
  })

  test('hands a card with nothing to drop back as it is', () => {
    expect(withReadableCards(gallery, app, admin)).toBe(gallery)
  })
})
