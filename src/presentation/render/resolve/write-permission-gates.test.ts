/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withExportCourtesy } from './write-permission-gates'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

const app = {
  name: 'atelier',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'billing', level: 50 },
      { name: 'assistant', level: 20 },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' }],
      permissions: { read: ['billing', 'assistant'], export: ['billing'] },
    },
  ],
} as unknown as App

const bound = (type: string) =>
  ({ type, dataSource: { table: 'customers' }, props: { id: type } }) as unknown as Component

const stampOf = (component: Component) =>
  (component.props as { readonly _canExport?: unknown } | undefined)?._canExport

describe('the export courtesy every records-drawing component reads', () => {
  test('a list, a board, a gallery, a calendar, a card and a record drawer are stamped alike', () => {
    for (const type of ['list', 'kanban', 'gallery', 'calendar', 'card', 'record-drawer']) {
      const assistant = { userId: 'u1', role: 'assistant' }
      expect(stampOf(withExportCourtesy(bound(type), { app, session: assistant })), type).toBe(
        false
      )
      const billing = { userId: 'u2', role: 'billing' }
      expect(stampOf(withExportCourtesy(bound(type), { app, session: billing })), type).toBe(
        undefined
      )
    }
  })

  test('a signed-out visitor is outside an audience naming roles, and a grid is left to its gates', () => {
    expect(stampOf(withExportCourtesy(bound('list'), { app, session: undefined }))).toBe(false)
    const assistant = { userId: 'u1', role: 'assistant' }
    expect(stampOf(withExportCourtesy(bound('table'), { app, session: assistant }))).toBe(undefined)
  })

  test('a table without an export audience stamps nothing', () => {
    const open = {
      ...app,
      tables: [{ ...app.tables![0], permissions: { read: ['assistant'] } }],
    } as unknown as App
    const assistant = { userId: 'u1', role: 'assistant' }
    expect(stampOf(withExportCourtesy(bound('list'), { app: open, session: assistant }))).toBe(
      undefined
    )
  })
})
