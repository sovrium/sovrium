/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Schema } from 'effect'
import { AppSchema, type App, type Table } from '@/domain/models/app'
import {
  authorityOnTable,
  lookUpAuthority,
  type AuthorityLookups,
} from '@/presentation/api/runtime/table-tool-authority'
import { authorityAccountOf } from './caller-authority'
import type { McpCaller } from './auth'

const decoded: App = Schema.decodeSync(AppSchema)({
  name: 'kb',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    groups: [{ name: 'reviewers' }],
  },
  tables: [1, 2, 3].map((id) => ({
    id,
    name: `t${id}`,
    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
    permissions: { read: ['admin', 'group:reviewers'] },
  })),
})

/** The third table carries row-level rules: assignment roles count there only. */
const tables: readonly Table[] = (decoded.tables ?? []).map((table, index) =>
  index === 2 ? ({ ...table, rowLevelPermissions: {} } as Table) : table
)
const app: App = { ...decoded, tables }

const caller: McpCaller = { role: 'member', accountRole: 'member', userId: 'user-1' }

const countingLookups = () => {
  const calls = { groups: 0, accessRoles: 0 }
  const lookups: AuthorityLookups<never, never> = {
    groupsOf: () =>
      Effect.sync(() => {
        calls.groups += 1
        return ['reviewers']
      }),
    accessRolesOf: () =>
      Effect.sync(() => {
        calls.accessRoles += 1
        return ['owner']
      }),
  }
  return { calls, lookups }
}

/** The caller's authority over `over`, as the MCP tools look it up. */
const resolveAuthorityForTables = (
  over: App,
  mcpCaller: McpCaller,
  asked: readonly Table[],
  lookups: AuthorityLookups<never, never>
) => Effect.runPromise(lookUpAuthority(over, authorityAccountOf(mcpCaller), asked, lookups))

describe('lookUpAuthority', () => {
  test('looks groups and assignment roles up once, however many tables are asked about', async () => {
    const { calls, lookups } = countingLookups()
    const authority = await resolveAuthorityForTables(app, caller, tables, lookups)
    expect(calls).toEqual({ groups: 1, accessRoles: 1 })
    expect(authority.groups).toEqual(['reviewers'])
    expect(authority.accessRoles).toEqual(['owner'])
  })

  test('skips the assignment-role lookup when no table has row-level rules', async () => {
    const { calls, lookups } = countingLookups()
    const authority = await resolveAuthorityForTables(app, caller, tables.slice(0, 2), lookups)
    expect(calls).toEqual({ groups: 1, accessRoles: 0 })
    expect(authority.accessRoles).toEqual([])
  })
})

describe('authorityOnTable', () => {
  test('keeps assignment roles only on a table with row-level rules', async () => {
    const { lookups } = countingLookups()
    const authority = await resolveAuthorityForTables(app, caller, tables, lookups)
    expect(authorityOnTable(authority, tables[0]!).accessRoles).toEqual([])
    expect(authorityOnTable(authority, tables[2]!).accessRoles).toEqual(['owner'])
    expect(authorityOnTable(authority, tables[0]!).groups).toEqual(['reviewers'])
  })

  test('matches the authority a single-table resolution gives', async () => {
    const { lookups } = countingLookups()
    const shared = await resolveAuthorityForTables(app, caller, tables, lookups)
    const alone = await Promise.all(
      tables.map((table) => resolveAuthorityForTables(app, caller, [table], lookups))
    )
    tables.forEach((table, index) => {
      expect(authorityOnTable(shared, table)).toEqual(alone[index]!)
    })
  })
})
