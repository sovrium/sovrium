/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withoutRefusedValues, withRecordRoleFields } from './caller-table-answer'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'

const permissionMap: CallerTableView['permissionMap'] = {
  table: { read: true, create: false, update: false, delete: false },
  fields: { title: { read: true, write: false }, tier: { read: true, write: false } },
}

describe('withoutRefusedValues', () => {
  test('the permission map loses a refused lookup, which is named apart', () => {
    const told = withoutRefusedValues({ views: [], permissionMap }, new Set(['tier']))
    expect(told.permissionMap?.fields).toEqual({ title: { read: true, write: false } })
    expect(told.refusedValues).toEqual(['tier'])
  })

  test('a reader with no permission map is told which values she is refused', () => {
    const viewed: CallerTableView = {
      views: [],
      permissionMap: undefined,
      boundView: { fields: ['title', 'tier'] },
    }
    expect(withoutRefusedValues(viewed, new Set(['tier']))).toEqual({
      ...viewed,
      refusedValues: ['tier'],
    })
  })

  test('the fields a view serves her lose a refused lookup', () => {
    const viewed: CallerTableView = {
      views: [],
      permissionMap: undefined,
      boundView: {},
      viewFields: ['title', 'tier'],
    }
    expect(withoutRefusedValues(viewed, new Set(['tier'])).viewFields).toEqual(['title'])
  })

  test('nothing refused leaves the answer as it is', () => {
    const answer: CallerTableView = { views: [], permissionMap }
    expect(withoutRefusedValues(answer, new Set())).toBe(answer)
  })
})

describe('withRecordRoleFields', () => {
  const app = {
    name: 'desk',
    auth: { strategies: [{ type: 'emailAndPassword' }], scopeTables: ['cases'] },
    tables: [
      {
        id: 1,
        name: 'cases',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'note', type: 'single-line-text' },
        ],
        permissions: { read: ['member'], fields: [{ field: 'note', read: ['client'] }] },
      },
    ],
  } as unknown as App
  const read = { app, tableName: 'cases', reader: { role: 'member', groups: [], signedOut: false } }
  const rows = { admission: { kind: 'every-row' }, grants: new Map([['1', ['client']]]) } as const

  test('names a field her role on one record opens', () => {
    const told = withRecordRoleFields({ views: [], permissionMap }, read, rows)
    expect(told.recordRoleFields).toEqual(['note'])
  })

  test('leaves the answer of a view that alone admits her', () => {
    const viewed: CallerTableView = { views: [], permissionMap: undefined, viewFields: ['title'] }
    expect(withRecordRoleFields(viewed, read, rows)).toBe(viewed)
  })
})
