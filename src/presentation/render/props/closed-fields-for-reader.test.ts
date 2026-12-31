/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { closedFieldsOf, writeOnlyNamedTo } from './closed-fields-for-reader'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { CallerReader } from '@/domain/models/app/tables/caller-record-gate-service'

const app = {
  name: 'cloud',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'apps',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' },
        { id: 2, name: 'budget', type: 'integer' },
        { id: 3, name: 'client_secret', type: 'single-line-text', writeOnly: true },
        { id: 4, name: 'signing_key', type: 'single-line-text', writeOnly: true },
      ],
      views: [
        { id: 'rotation', name: 'Rotation', fields: ['slug', 'client_secret'] },
        { id: 'whole', name: 'Whole' },
      ],
      permissions: {
        read: ['admin'],
        fields: [
          { field: 'budget', read: ['admin'] },
          { field: 'signing_key', read: ['admin', 'member'] },
        ],
      },
    },
  ],
} as unknown as App
const table = app.tables![0]!

const member = {
  userId: 'u1',
  role: 'member',
  groups: [],
  accessRoles: [],
  isUnrestricted: false,
} as unknown as CallerReader

const answer = (parts: object) => ({ views: [], ...parts }) as unknown as CallerTableView
const closed = (parts: object, reader: CallerReader | undefined, view?: string) => [
  ...closedFieldsOf(table, answer(parts), { app, reader, view }),
]

const map = (...names: readonly string[]) => ({
  permissionMap: { fields: Object.fromEntries(names.map((name) => [name, { read: true }])) },
})

describe('closedFieldsOf', () => {
  test('for someone the table answers, what her map leaves out, whatever a view lists', () => {
    expect(closed(map('slug'), member)).toEqual(['budget'])
    expect(closed(map('slug', 'budget'), member, 'rotation')).toEqual([])
  })

  test('for someone a view alone lets in, what the view leaves out, write-only fields included', () => {
    expect(closed({ viewFields: ['slug'] }, member, 'rotation')).toEqual(['budget', 'signing_key'])
    expect(closed({ viewFields: ['slug'] }, member, 'whole')).toEqual(['budget'])
  })

  test('names no write-only field to a visitor who is not signed in', () => {
    expect(closed({ viewFields: ['slug'] }, undefined, 'whole')).toEqual([
      'budget',
      'client_secret',
      'signing_key',
    ])
  })

  test('for a reader answered neither, what her field rules close', () => {
    expect(closed({}, member)).toEqual(['budget', 'client_secret', 'signing_key'])
  })
})

describe('writeOnlyNamedTo', () => {
  test('names the write-only fields her field rules open, and none to a visitor', () => {
    expect([...writeOnlyNamedTo(table, { app, reader: member })]).toEqual([
      'client_secret',
      'signing_key',
    ])
    expect([...writeOnlyNamedTo(table, { app, reader: undefined })]).toEqual([])
  })
})
