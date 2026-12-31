/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { routesAnswerFor } from './caller-table-reader'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const as = (role: string) =>
  ({
    userId: `u-${role}`,
    role,
    email: `${role}@desk.example`,
    groups: [],
  }) as unknown as SessionInfo

describe('routesAnswerFor — the fields a view serves a reader the table answers no map', () => {
  const app = {
    name: 'desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'staff',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' },
          { id: 2, name: 'squad', type: 'single-line-text' },
          { id: 3, name: 'band', type: 'single-line-text' },
        ],
        permissions: { read: ['admin'], fields: [{ field: 'band', read: ['admin'] }] },
        views: [
          { id: 'directory', name: 'Directory', permissions: { read: ['member'] } },
          { id: 'names', name: 'N', fields: ['full_name', 'band'], permissions: { public: true } },
          { id: 'bands', name: 'Bands', fields: ['band'], permissions: { read: ['member'] } },
          { id: 'inherited', name: 'Inherited' },
        ],
      },
    ],
  } as unknown as App
  const servedTo = async (session: SessionInfo | undefined, view?: string) =>
    (await routesAnswerFor(app, 'staff', session, { view })).viewFields

  test('a view listing none serves the table’s fields she may read', async () => {
    expect(await servedTo(as('member'), 'directory')).toEqual(['full_name', 'squad'])
  })

  test('a view listing fields serves those she may read, and none when all are closed', async () => {
    expect(await servedTo(as('member'), 'names')).toEqual(['full_name'])
    expect(await servedTo(as('member'), 'bands')).toEqual([])
  })

  test('a visitor on a public view is served by the same rule', async () => {
    expect(await servedTo(undefined, 'names')).toEqual(['full_name'])
  })

  test('nothing is said of a view that refuses her, or when no view is named', async () => {
    expect(await servedTo(as('member'), 'inherited')).toBeUndefined()
    expect(await servedTo(undefined, 'directory')).toBeUndefined()
    expect(await servedTo(as('member'))).toBeUndefined()
  })

  test('an admin, whom the table answers a map, is judged by it alone', async () => {
    const answer = await routesAnswerFor(app, 'staff', as('admin'), { view: 'directory' })
    expect(answer.viewFields).toBeUndefined()
    expect(Object.keys(answer.permissionMap?.fields ?? {})).toEqual(['full_name', 'squad', 'band'])
  })
})

describe('routesAnswerFor — a visitor who typed the read password', () => {
  const app = {
    name: 'press-room',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'releases',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'embargo_note', type: 'single-line-text' },
        ],
        permissions: {
          read: ['admin'],
          readPassword: '$env.PRESS_PASSWORD',
          fields: [{ field: 'embargo_note', read: ['admin'] }],
        },
        views: [{ id: 'recent', name: 'Recent', fields: ['title'] }],
      },
    ],
  } as unknown as App
  const mapFor = async (session: SessionInfo | undefined, unlocked: ReadonlySet<string>) =>
    (await routesAnswerFor(app, 'releases', session, { unlocked })).permissionMap

  test('is answered a map of the fields its rows show her, and no write', async () => {
    const map = await mapFor(undefined, new Set(['$env.PRESS_PASSWORD']))
    expect(Object.keys(map?.fields ?? {})).toEqual(['title'])
    expect(map?.table).toEqual({ read: true, create: false, update: false, delete: false })
  })

  test('is answered no view of the table that declares no public grant', async () => {
    const unlocked = new Set(['$env.PRESS_PASSWORD'])
    const answer = await routesAnswerFor(app, 'releases', undefined, { view: 'recent', unlocked })
    expect(answer).toMatchObject({ views: [], boundView: undefined })
    expect(answer.viewFields).toBeUndefined()
  })

  test('is answered, with no sign-in, each view asking for no grant of its own', async () => {
    const { auth: _auth, ...rest } = app
    const [releases] = app.tables ?? []
    const round = { id: 'round', name: 'Round', permissions: { read: 'authenticated' } }
    const views = [...(releases?.views ?? []), round]
    const open = { ...rest, tables: [{ ...releases, views }] } as unknown as App
    const answer = (view: string, unlocked: ReadonlySet<string>) =>
      routesAnswerFor(open, 'releases', undefined, { view, unlocked })
    const recent = { id: 'recent', name: 'Recent', fields: ['title'] }
    const typed = await answer('recent', new Set(['$env.PRESS_PASSWORD']))
    expect(typed).toMatchObject({ views: [recent], boundView: recent })
    expect((await answer('round', new Set(['$env.PRESS_PASSWORD']))).boundView).toBeUndefined()
    expect(await answer('recent', new Set())).toMatchObject({ views: [], boundView: undefined })
  })

  test('is told of the grouping of a public view, which its route gives a table reader', async () => {
    const [releases] = app.tables ?? []
    const byTitle = { id: 'by_title', name: 'By title', groupBy: { field: 'title' } }
    const fields = [...(releases?.fields ?? []), { id: 3, name: 'week', type: 'single-line-text' }]
    const views = [{ ...byTitle, fields: ['week'], permissions: { public: true } }]
    const grouped = { ...app, tables: [{ ...releases, fields, views }] } as unknown as App
    const groupingFor = async (unlocked: ReadonlySet<string>) =>
      (await routesAnswerFor(grouped, 'releases', undefined, { view: 'by_title', unlocked }))
        .boundView
    expect(await groupingFor(new Set(['$env.PRESS_PASSWORD']))).toMatchObject({
      groupBy: { field: 'title' },
    })
    expect(await groupingFor(new Set())).not.toHaveProperty('groupBy')
  })

  test('is answered none for another password, nor is someone signed in', async () => {
    expect(await mapFor(undefined, new Set(['$env.OTHER_PASSWORD']))).toBeUndefined()
    expect(await mapFor(as('member'), new Set(['$env.PRESS_PASSWORD']))).toBeUndefined()
  })
})
