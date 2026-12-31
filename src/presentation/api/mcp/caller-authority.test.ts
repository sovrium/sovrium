/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Schema } from 'effect'
import { AppSchema, type App } from '@/domain/models/app'
import {
  appGrantsReferenceGroups,
  lookUpAuthority,
  passesTablePermission,
} from '@/presentation/api/runtime/table-tool-authority'
import { authorityAccountOf, findFirstFieldWriteViolation } from './caller-authority'
import type { McpCaller } from './auth'

/**
 * `editor` ranks above `member`, `guest` below it. The MCP caller squeezes
 * both to `member`; every assertion below would pass for the wrong reason if
 * the permission path read that squeezed role.
 */
const app: App = Schema.decodeSync(AppSchema)({
  name: 'kb',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'editor', description: 'Writes documents', level: 60 },
      { name: 'guest', description: 'Reads only', level: 10 },
    ],
    groups: [{ name: 'reviewers' }],
  },
  tables: [
    {
      id: 1,
      name: 'documents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
      permissions: {
        read: ['admin', 'editor', 'member'],
        create: ['editor'],
        update: ['member', 'editor'],
        delete: ['editor'],
        fields: [{ field: 'status', write: ['member', 'editor'] }],
      },
    },
    {
      id: 2,
      name: 'reviews',
      fields: [{ id: 1, name: 'note', type: 'long-text' }],
      permissions: { read: ['admin'], update: ['group:reviewers'] },
    },
  ],
})

const documents = app.tables![0]!
const reviews = app.tables![1]!

const caller = (accountRole: string | undefined, userId = 'user-1'): McpCaller => ({
  role: 'member',
  userId,
  ...(accountRole === undefined ? {} : { accountRole }),
})

/** No lookup made: the role alone, as a caller whose groups cannot matter. */
const noLookups = {
  groupsOf: () => Effect.succeed<readonly string[]>([]),
  accessRolesOf: () => Effect.succeed<readonly string[]>([]),
}

/** The authority an MCP caller is judged by, through the one lookup every surface makes. */
const resolve = (
  mcpCaller: McpCaller,
  groupsOf: (userId: string) => Effect.Effect<readonly string[]> = noLookups.groupsOf,
  over: App = app
) =>
  Effect.runPromise(
    lookUpAuthority(over, authorityAccountOf(mcpCaller), over.tables ?? [], {
      ...noLookups,
      groupsOf,
    })
  )

const authorityFor = (accountRole: string) => resolve(caller(accountRole))

describe('authorityAccountOf + lookUpAuthority', () => {
  test('uses the account role, not the three-tier MCP role', async () => {
    const authority = await resolve(caller('editor'))
    expect(authority.role).toBe('editor')
  })

  test('falls back to the MCP role when no account role is known', async () => {
    const authority = await resolve(caller(undefined))
    expect(authority.role).toBe('member')
  })

  test('adds group memberships to the effective roles', async () => {
    const authority = await resolve(caller('guest'), () => Effect.succeed(['reviewers']))
    expect(authority.effectiveRoles).toEqual(['guest', 'group:reviewers'])
    expect(authority.groups).toEqual(['reviewers'])
    expect(passesTablePermission(app, reviews, 'update', authority)).toBe(true)
  })

  test('skips the group lookup when no grant names a group', async () => {
    const withoutGroups: App = { ...app, tables: [documents] }
    const calls: string[] = []
    await resolve(
      caller('guest'),
      (userId) =>
        Effect.sync(() => {
          calls.push(userId)
          return []
        }),
      withoutGroups
    )
    expect(calls).toEqual([])
  })

  test('skips the group lookup for a caller with no user', async () => {
    const calls: string[] = []
    await resolve({ role: 'member', userId: undefined }, (userId) =>
      Effect.sync(() => {
        calls.push(userId)
        return []
      })
    )
    expect(calls).toEqual([])
  })
})

describe('appGrantsReferenceGroups', () => {
  test('is true when any table grant names a group', () => {
    expect(appGrantsReferenceGroups(app)).toBe(true)
    expect(appGrantsReferenceGroups({ ...app, tables: [documents] })).toBe(false)
  })

  test('is true when a grant names a role held inside an organisation', () => {
    const contracts = { ...documents, permissions: { read: ['organization:owner'] } }
    expect(appGrantsReferenceGroups({ ...app, tables: [documents, contracts] })).toBe(true)
  })
})

describe('passesTablePermission', () => {
  test('admits a custom role the table names', async () => {
    expect(passesTablePermission(app, documents, 'create', await authorityFor('editor'))).toBe(true)
  })

  test('refuses a custom role ranked below member on a grant naming member', async () => {
    const guest = await authorityFor('guest')
    expect(passesTablePermission(app, documents, 'update', guest)).toBe(false)
  })

  test('gates read and list on permissions.read', async () => {
    const guest = await authorityFor('guest')
    expect(passesTablePermission(app, documents, 'read', guest)).toBe(false)
    expect(passesTablePermission(app, documents, 'list', guest)).toBe(false)
    const member = await authorityFor('member')
    expect(passesTablePermission(app, reviews, 'list', member)).toBe(false)
  })
})

describe('findFirstFieldWriteViolation', () => {
  test('lets a custom role write a field granted to it', async () => {
    expect(
      findFirstFieldWriteViolation(app, documents, await authorityFor('editor'), {
        status: 'published',
      })
    ).toBeUndefined()
  })

  test('refuses a role ranked below member a field granted to member', async () => {
    expect(
      findFirstFieldWriteViolation(app, documents, await authorityFor('guest'), {
        title: 'Draft',
        status: 'published',
      })
    ).toBe('status')
  })
})
