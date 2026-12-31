/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { UserDirectoryRepository } from '@/application/ports/repositories/auth/user-directory-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { listMentionableUsersProgram } from './comment-mention-picker-programs'
import { resolveCreatedCommentMentions } from './comment-mention-programs'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App, Table } from '@/domain/models/app'
import type { RowLevelPermissions } from '@/domain/models/app/tables/permissions'

/** A directory of `count` members whose ids sort in name order. */
const people = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `u${String(index).padStart(4, '0')}`,
    name: `Person ${String(index).padStart(4, '0')}`,
    image: null,
  }))

/** Counts every read of an address the picker makes: one by one, or in a batch. */
const probe = (directory: ReturnType<typeof people>, requester: string) => {
  const calls = { single: 0, batches: [] as number[] }
  const layer = Layer.mergeAll(
    Layer.succeed(UserDirectoryRepository, {
      listPickableUsers: (query: { readonly limit: number; readonly after?: { id: string } }) => {
        const start =
          query.after === undefined
            ? 0
            : directory.findIndex((user) => user.id === query.after?.id) + 1
        return Effect.succeed(directory.slice(start, start + query.limit))
      },
      findPickableUsersByIds: (ids: readonly string[]) =>
        Effect.succeed(directory.filter((user) => ids.includes(user.id))),
    } as unknown as UserDirectoryRepository['Service']),
    Layer.succeed(AuthRepository, {
      getUserRoles: (ids: readonly string[]) =>
        Effect.succeed(new Map(ids.map((id) => [id, 'member'] as const))),
      getUserGroups: () => Effect.succeed([]),
      findUserEmailById: (userId: string) => {
        calls.single += 1
        return Effect.succeed(`${userId}@example.com`)
      },
      findUserEmailsByIds: (ids: readonly string[]) => {
        calls.batches = [...calls.batches, ids.length]
        return Effect.succeed(new Map(ids.map((id) => [id, `${id}@example.com`] as const)))
      },
    } as unknown as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, {
      fetchUserAccessRoles: () => Effect.succeed([]),
      fetchUserAssignments: () => Effect.succeed([]),
    } as unknown as DataSourceRepository['Service']),
    Layer.succeed(TableRepository, {
      getRecord: () => Effect.succeed({ id: 1, owner: 'u0005', requester: requester }),
    } as unknown as TableRepository['Service'])
  )
  return { calls, layer }
}

const tableWith = (rowLevelPermissions: RowLevelPermissions): Table =>
  ({
    id: 1,
    name: 'tickets',
    fields: [
      { id: 1, name: 'owner', type: 'single-line-text' },
      { id: 2, name: 'requester', type: 'single-line-text' },
    ],
    permissions: { read: ['member'] },
    rowLevelPermissions,
  }) as unknown as Table

const scopeOf = (table: Table) => ({
  app: {
    name: 'helpdesk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [table],
  } as unknown as App,
  table,
  recordId: '1',
  session: { userId: 'writer' } as unknown as UserSession,
  term: undefined,
})

describe('the mention picker reads addresses only when a rule names one', () => {
  test('a rule that never names the email reads no address at all', async () => {
    const directory = people(150)
    const { calls, layer } = probe(directory, 'nobody@example.com')
    const table = tableWith({
      read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
    })
    const offered = await Effect.runPromise(
      listMentionableUsersProgram(scopeOf(table)).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(offered.map((user) => user.id)).toEqual(['u0005'])
    expect(calls).toEqual({ single: 0, batches: [] })
  })

  test('a rule naming the email reads every candidate of a page in ONE query, never one by one', async () => {
    const directory = people(150)
    const { calls, layer } = probe(directory, 'u0120@example.com')
    const table = tableWith({
      read: { when: { field: 'requester', operator: 'eq', value: '$currentUser.email' } },
    })
    const offered = await Effect.runPromise(
      listMentionableUsersProgram(scopeOf(table)).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(offered.map((user) => user.id)).toEqual(['u0120'])
    // Two directory pages (100 + 50 people): one batch each, no single lookup.
    expect(calls).toEqual({ single: 0, batches: [100, 50] })
  })
})

/** Counts every grant read the picker makes: one person at a time, or a page at once. */
const grantProbe = (directory: ReturnType<typeof people>) => {
  const calls = {
    singles: 0,
    groups: [] as number[],
    accessRoles: [] as number[],
    assignments: [] as string[],
  }
  const countSingle = <A>(value: A) => {
    calls.singles += 1
    return Effect.succeed(value)
  }
  const layer = Layer.mergeAll(
    Layer.succeed(UserDirectoryRepository, {
      listPickableUsers: (query: { readonly limit: number; readonly after?: { id: string } }) => {
        const start =
          query.after === undefined
            ? 0
            : directory.findIndex((user) => user.id === query.after?.id) + 1
        return Effect.succeed(directory.slice(start, start + query.limit))
      },
      findPickableUsersByIds: (ids: readonly string[]) =>
        Effect.succeed(directory.filter((user) => ids.includes(user.id))),
    } as unknown as UserDirectoryRepository['Service']),
    Layer.succeed(AuthRepository, {
      getUserRoles: (ids: readonly string[]) =>
        Effect.succeed(new Map(ids.map((id) => [id, 'member'] as const))),
      getUserGroups: () => countSingle([] as readonly string[]),
      getUsersGroups: (ids: readonly string[]) => {
        calls.groups = [...calls.groups, ids.length]
        // Every tenth person is in the auditors group.
        return Effect.succeed(
          new Map(ids.filter((id) => id.endsWith('0')).map((id) => [id, ['auditors']] as const))
        )
      },
      findUserEmailById: () => countSingle(undefined),
      findUserEmailsByIds: () => Effect.succeed(new Map()),
    } as unknown as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, {
      fetchUserAccessRoles: () => countSingle([] as readonly string[]),
      fetchUserAssignments: () => countSingle([] as readonly string[]),
      fetchUsersAccessRoles: (ids: readonly string[]) => {
        calls.accessRoles = [...calls.accessRoles, ids.length]
        return Effect.succeed(new Map())
      },
      fetchUsersAssignments: (ids: readonly string[], slug: string) => {
        calls.assignments = [...calls.assignments, `${slug}:${ids.length}`]
        // Only u0120 is assigned the record's client.
        return Effect.succeed(new Map(ids.includes('u0120') ? [['u0120', ['7']] as const] : []))
      },
    } as unknown as DataSourceRepository['Service']),
    Layer.succeed(TableRepository, {
      getRecord: () => Effect.succeed({ id: 1, client: '7' }),
    } as unknown as TableRepository['Service'])
  )
  return { calls, layer }
}

describe('the mention picker reads readers’ grants one directory page at a time', () => {
  test('groups, access roles and assignments are each read once per page, never per person', async () => {
    const directory = people(150)
    const { calls, layer } = grantProbe(directory)
    const table = {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'client', type: 'single-line-text' }],
      permissions: { read: ['group:auditors'] },
      rowLevelPermissions: {
        read: {
          when: { field: 'client', operator: 'in', value: '$currentUser.assignments.clients' },
        },
      },
    } as unknown as Table
    const scope = {
      ...scopeOf(table),
      app: {
        name: 'helpdesk',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'auditors' }],
          scopeTables: ['clients'],
        },
        tables: [table],
      } as unknown as App,
    }
    const offered = await Effect.runPromise(
      listMentionableUsersProgram(scope).pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH))
    )
    expect(offered.map((user) => user.id)).toEqual(['u0120'])
    // Two directory pages (100 + 50 people). The role alone admits nobody, so
    // every candidate's groups and access roles are read — in one query a page.
    // The rule's scope table is read once a page for the table's readers alone
    // (every tenth person: 10, then 5).
    expect(calls).toEqual({
      singles: 0,
      groups: [100, 50],
      accessRoles: [100, 50],
      assignments: ['clients:10', 'clients:5'],
    })
  })
})

/** A directory where even-numbered people are members and odd-numbered ones viewers. */
const commentReadersProbe = (directory: ReturnType<typeof people>) =>
  Layer.mergeAll(
    Layer.succeed(UserDirectoryRepository, {
      listPickableUsers: (query: { readonly limit: number; readonly after?: { id: string } }) => {
        const start =
          query.after === undefined
            ? 0
            : directory.findIndex((user) => user.id === query.after?.id) + 1
        return Effect.succeed(directory.slice(start, start + query.limit))
      },
      findPickableUsersByIds: (ids: readonly string[]) =>
        Effect.succeed(directory.filter((user) => ids.includes(user.id))),
    } as unknown as UserDirectoryRepository['Service']),
    Layer.succeed(AuthRepository, {
      getUserRoles: (ids: readonly string[]) =>
        Effect.succeed(
          new Map(
            ids.map((id) => [id, Number(id.slice(1)) % 2 === 0 ? 'member' : 'viewer'] as const)
          )
        ),
      getUsersGroups: () => Effect.succeed(new Map()),
    } as unknown as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, {
      fetchUsersAccessRoles: () => Effect.succeed(new Map()),
    } as unknown as DataSourceRepository['Service']),
    Layer.succeed(TableRepository, {
      getRecord: () => Effect.succeed({ id: 1 }),
    } as unknown as TableRepository['Service'])
  )

describe('the comment audience is the table’s comment readers', () => {
  const deals = {
    id: 61,
    name: 'deals',
    fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
    permissions: { read: ['member', 'viewer'], readComments: ['member'] },
  } as unknown as Table
  const scope = { ...scopeOf(deals), recordId: '1' }

  test('the mention picker offers only the people the comment readers admit', async () => {
    const offered = await Effect.runPromise(
      listMentionableUsersProgram(scope).pipe(
        Effect.provide(commentReadersProbe(people(6))),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(offered.map((user) => user.id)).toEqual(['u0000', 'u0002', 'u0004'])
  })

  test('a mention of a reader of the record outside the comment readers reaches nobody', async () => {
    const mentioned = await Effect.runPromise(
      resolveCreatedCommentMentions(scope, '@[u0001] and @[u0002], look', []).pipe(
        Effect.provide(commentReadersProbe(people(6))),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(mentioned.ids).toEqual(['u0002'])
    expect(mentioned.mentions.map((mention) => mention.id)).toEqual(['u0002'])
  })

  test('a table naming no comment readers keeps every reader of the record', async () => {
    const open = { ...deals, permissions: { read: ['member', 'viewer'] } } as unknown as Table
    const offered = await Effect.runPromise(
      listMentionableUsersProgram({ ...scopeOf(open), recordId: '1' }).pipe(
        Effect.provide(commentReadersProbe(people(4))),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(offered.map((user) => user.id)).toEqual(['u0000', 'u0001', 'u0002', 'u0003'])
  })
})
