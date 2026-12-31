/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  answersRecords,
  readableBy,
  readsAsDeclared,
  servesField,
  viewServesField,
} from './reader-field-judge'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const appWith = (permissions: object, more: object = {}) =>
  ({
    name: 'removals',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'quotes',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text' },
          { id: 2, name: 'price', type: 'integer' },
          { id: 3, name: 'cost', type: 'integer' },
        ],
        views: [
          { id: 'sent', name: 'Sent', fields: ['client'], permissions: { read: ['member'] } },
          { id: 'all', name: 'All', permissions: { read: ['member'] } },
          { id: 'mine', name: 'Mine', permissions: { read: ['admin'] } },
        ],
        permissions: { fields: [{ field: 'cost', read: ['admin'] }], ...permissions },
      },
    ],
    ...more,
  }) as unknown as App

const closed = appWith({ read: ['admin'] })
const open = appWith({ read: ['admin', 'member'] })
const quotes = (app: App) => app.tables![0]!
const as = (role: string) => ({ userId: 'u1', role }) as SessionInfo
const viewsNamed = (app: App, ...ids: readonly string[]) =>
  (quotes(app).views ?? []).filter((view) => ids.includes(String(view.id)))

const served = (app: App, field: string, ...views: readonly string[]) =>
  servesField(quotes(app), field, viewsNamed(app, ...views), { app, session: as('member') })

const answers = (app: App, session?: SessionInfo, unlocked?: ReadonlySet<string>) =>
  answersRecords(quotes(app), { app, session, unlocked })

describe('servesField', () => {
  test('by the table that answers her, a view leaving it out included', () => {
    expect(served(open, 'price', 'sent')).toBe(true)
    expect(served(open, 'cost', 'sent')).toBe(false)
  })

  test('by a view she may open: the fields it lists, or every one her rules allow', () => {
    expect(served(closed, 'client', 'sent')).toBe(true)
    expect(served(closed, 'price', 'sent')).toBe(false)
    expect(served(closed, 'price', 'all')).toBe(true)
    expect(served(closed, 'cost', 'all')).toBe(false)
    expect(served(closed, 'client', 'mine')).toBe(false)
    expect(served(closed, 'client')).toBe(false)
  })
})

const through = (app: App, view: string, field: string, session?: SessionInfo) => {
  const [read] = viewsNamed(app, view)
  return viewServesField(quotes(app), read!, field, { app, session })
}

describe('viewServesField', () => {
  test('the fields a view lists alone, whoever reads its table', () => {
    const shared = appWith({ read: ['admin'], share: ['admin'] })
    const served = [open, closed, shared].map((app) =>
      ['client', 'price', 'cost'].filter((field) => through(app, 'sent', field, as('member')))
    )
    expect(served).toEqual([['client'], ['client'], ['client']])
  })

  test('every field her rules allow of a view listing none, and nothing of one refusing her', () => {
    expect(through(open, 'all', 'price', as('member'))).toBe(true)
    expect(through(open, 'all', 'cost', as('member'))).toBe(false)
    expect(through(open, 'mine', 'client', as('member'))).toBe(false)
    expect(through(open, 'all', 'price')).toBe(false)
  })
})

describe('answersRecords', () => {
  test('where the table admits her, or may share a record with her', () => {
    expect(answers(open, as('member'))).toBe(true)
    expect(answers(closed, as('member'))).toBe(false)
    expect(answers(appWith({ read: ['admin'], share: ['admin'] }), as('member'))).toBe(true)
  })

  test('where she typed the table password, and where nobody says whether she did', () => {
    const app = appWith({ read: ['admin'], readPassword: '$env.QUOTES_PASSWORD' })
    const typed = new Set(['$env.QUOTES_PASSWORD'])
    expect(answers(app, undefined, typed)).toBe(true)
    expect(answers(app, as('member'), typed)).toBe(false)
    expect(answers(app, undefined, new Set(['$env.JOBS_PASSWORD']))).toBe(false)
    expect(answers(app, undefined, new Set())).toBe(false)
    expect(answers(app)).toBe(true)
  })
})

test('readsAsDeclared: an admin, and the operator of a mounted console', () => {
  expect(readsAsDeclared({ app: closed, session: as('admin') })).toBe(true)
  expect(readsAsDeclared({ app: closed, session: as('member') })).toBe(false)
  expect(readsAsDeclared({ app: closed, session: undefined })).toBe(false)
  const visited = { auth: undefined }
  const mounted = { ...visited, mountBasePath: '/_admin' }
  expect(readsAsDeclared({ app: appWith({}, visited), session: undefined })).toBe(false)
  expect(readsAsDeclared({ app: appWith({}, mounted), session: undefined })).toBe(true)
})

test('readableBy: a field of her own rules', () => {
  const reads = readableBy(open, quotes(open), as('member'))
  expect(['client', 'price', 'cost'].filter(reads)).toEqual(['client', 'price'])
})

const plain = (id: number, name: string) => ({ id, name, type: 'single-line-text' })

test('readableBy: a lookup over a field kept to someone, but on a mounted console', () => {
  const depot = {
    id: 2,
    name: 'depot',
    type: 'relationship',
    relatedTable: 'depots',
    relationType: 'many-to-one',
  }
  const wayIn = {
    id: 3,
    name: 'way_in',
    type: 'lookup',
    relationshipField: 'depot',
    relatedField: 'gate_code',
  }
  const tables = [
    {
      id: 1,
      name: 'jobs',
      fields: [plain(1, 'client'), depot, wayIn],
      permissions: { read: 'all' },
    },
    {
      id: 2,
      name: 'depots',
      fields: [plain(1, 'town'), plain(2, 'gate_code')],
      permissions: { read: 'all', fields: [{ field: 'gate_code', read: 'authenticated' }] },
    },
  ]
  const readIn = (more: object) => {
    const app = { name: 'removals', tables, ...more } as unknown as App
    return ['client', 'way_in'].filter(readableBy(app, app.tables![0]!, undefined))
  }
  expect(readIn({})).toEqual(['client'])
  expect(readIn({ mountBasePath: '/_admin' })).toEqual(['client', 'way_in'])
})
