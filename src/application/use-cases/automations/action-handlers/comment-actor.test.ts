/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { commentActorOf, threadReachOf } from './comment-actor'
import type { AutomationContext } from './shared'
import type { App, Table } from '@/domain/models/app'

const context = (overrides: Partial<AutomationContext>): AutomationContext => ({
  id: '1',
  name: 'answer',
  ...overrides,
})

describe('commentActorOf', () => {
  test('a run nobody started acts as the system by default', () => {
    expect(commentActorOf({}, context({ userId: 'u1' }))).toEqual({ kind: 'system' })
  })

  test('runAs triggering-user acts as the triggering user', () => {
    expect(commentActorOf({ runAs: 'triggering-user' }, context({ userId: 'u1' }))).toEqual({
      kind: 'user',
      userId: 'u1',
    })
  })

  test('a hand-started run acts as its starter, whatever runAs says', () => {
    expect(commentActorOf({}, context({ startedByHand: true, userId: 'u1' }))).toEqual({
      kind: 'user',
      userId: 'u1',
    })
  })

  test('a hand-started run that names no starter acts as nobody, never as the system', () => {
    expect(commentActorOf({}, context({ startedByHand: true }))).toBeUndefined()
  })

  test('a run a signed-out visitor started acts as nobody', () => {
    expect(
      commentActorOf({}, context({ startedByHand: true, startedAsGuest: true, userId: 'guest' }))
    ).toBeUndefined()
  })
})

/** Services where `u-member` holds `member`, `u-viewer` holds `viewer`, and record 1 exists. */
const reachServices = Layer.mergeAll(
  Layer.succeed(AuthRepository, {
    isActiveUser: () => Effect.succeed(true),
    getUserRole: (userId: string) => Effect.succeed(userId === 'u-member' ? 'member' : 'viewer'),
    getUserGroups: () => Effect.succeed([]),
    findUserEmailById: (userId: string) => Effect.succeed(`${userId}@desk.test`),
  } as unknown as AuthRepository['Service']),
  Layer.succeed(DataSourceRepository, {
    fetchUserAccessRoles: () => Effect.succeed([]),
    fetchUserAssignments: () => Effect.succeed([]),
  } as unknown as DataSourceRepository['Service']),
  Layer.succeed(TableRepository, {
    getRecord: () => Effect.succeed({ id: 1, name: 'Autumn restock' }),
  } as unknown as TableRepository['Service'])
)

const deals = {
  id: 61,
  name: 'deals',
  fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
  permissions: { read: ['member', 'viewer'], readComments: ['member'] },
  comments: {},
} as unknown as Table
const deskApp = { name: 'desk', auth: {}, tables: [deals] } as unknown as App

const reachOf = (table: Table, app: App, userId: string) =>
  Effect.runPromise(
    threadReachOf(app, table, userId, '1').pipe(
      Effect.provide(reachServices),
      withinReach(NEUTRAL_REACH)
    )
  )

describe('threadReachOf', () => {
  test('a reader of the record outside the comment readers has no reach on its thread', async () => {
    expect(await reachOf(deals, deskApp, 'u-viewer')).toBeUndefined()
    // Control: with no comment readers declared, the same reader reaches the thread.
    const open = {
      ...deals,
      permissions: { read: ['member', 'viewer'] },
    } as unknown as Table
    const openApp = { name: 'desk', auth: {}, tables: [open] } as unknown as App
    expect((await reachOf(open, openApp, 'u-viewer'))?.role).toBe('viewer')
  })

  test('a comment reader reaches the thread, and an undeclared comment grant lets her post', async () => {
    const reach = await reachOf(deals, deskApp, 'u-member')
    expect(reach?.role).toBe('member')
    expect(reach?.mayComment).toBe(true)
  })

  test('the same holds through inherit', async () => {
    const lines = {
      id: 62,
      name: 'deal_lines',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      permissions: { inherit: 'deals' },
      comments: {},
    } as unknown as Table
    const app = { name: 'desk', auth: {}, tables: [deals, lines] } as unknown as App
    expect(await reachOf(lines, app, 'u-viewer')).toBeUndefined()
    expect((await reachOf(lines, app, 'u-member'))?.mayComment).toBe(true)
  })
})
