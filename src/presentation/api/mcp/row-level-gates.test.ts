/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildReadListFilter,
  recordPassesReadPredicate,
} from '@/application/use-cases/tables/permissions/row-level-read-filter'
import { createIsInScope, existingRowIsInScope } from './row-level-write-gate'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App, Table } from '@/domain/models/app'
import type { CurrentUserContext } from '@/domain/models/app/tables/row-level-evaluator-service'
import type { RequestContext } from '@/infrastructure/logging/request-effect'

const OWNER_IS_CALLER = { field: 'owner', operator: 'eq', value: '$currentUser.id' } as const

const notes = (rowLevelPermissions?: unknown): Table =>
  ({
    id: 1,
    name: 'notes',
    fields: [{ id: 1, name: 'owner', type: 'single-line-text' }],
    ...(rowLevelPermissions === undefined ? {} : { rowLevelPermissions }),
  }) as unknown as Table

const scoped = notes({
  read: { when: OWNER_IS_CALLER },
  create: { when: OWNER_IS_CALLER },
  write: { when: OWNER_IS_CALLER },
  delete: { when: OWNER_IS_CALLER },
})

const alice: CurrentUserContext = {
  userId: 'alice',
  email: 'alice@example.com',
  role: 'member',
  isUnrestricted: false,
  assignments: new Map(),
  heldFields: new Map(),
}

const ownRow = { owner: 'alice' }

const app = { name: 'notes-app', tables: [scoped] } as unknown as App

/** The authority the MCP table gate resolved for a member with no group or assignment. */
const member = { role: 'member', effectiveRoles: ['member'], groups: [], accessRoles: [] }

const createInScope = (
  table: Table,
  fields: Readonly<Record<string, unknown>>,
  ctx: CurrentUserContext | undefined
): boolean => createIsInScope({ app, table, authority: member, fields, ctx })

describe('row-level gates for a caller with no identity', () => {
  test('the list filter matches nothing when the table declares a read rule', () => {
    expect(buildReadListFilter(scoped, undefined)).toBe('empty')
  })

  test('a fetched row is out of scope when the table declares a read rule', () => {
    expect(recordPassesReadPredicate(scoped, ownRow, undefined)).toBe(false)
  })

  test('a create is refused when the table declares a create rule', () => {
    expect(createInScope(scoped, ownRow, undefined)).toBe(false)
  })

  test('an update and a delete are refused before any row is fetched', async () => {
    const input = {
      app,
      table: scoped,
      authority: member,
      session: {} as UserSession,
      recordId: '1',
      ctx: undefined,
      // Never reached: both refusals come before any row is fetched.
      domainContext: {} as RequestContext,
    }
    expect(await existingRowIsInScope({ ...input, op: 'write' })).toBe(false)
    expect(await existingRowIsInScope({ ...input, op: 'delete' })).toBe(false)
  })

  test('a table without row-level rules is not scoped at all', () => {
    const open = notes()
    expect(buildReadListFilter(open, undefined)).toBeUndefined()
    expect(recordPassesReadPredicate(open, ownRow, undefined)).toBe(true)
    expect(createInScope(open, ownRow, undefined)).toBe(true)
  })
})

describe('row-level gates for an identified caller (control)', () => {
  test('the caller passes on a row it owns and fails on a row it does not', () => {
    expect(recordPassesReadPredicate(scoped, ownRow, alice)).toBe(true)
    expect(recordPassesReadPredicate(scoped, { owner: 'bob' }, alice)).toBe(false)
    expect(createInScope(scoped, ownRow, alice)).toBe(true)
    expect(createInScope(scoped, { owner: 'bob' }, alice)).toBe(false)
  })

  test('an unrestricted caller skips row scoping', () => {
    const admin = { ...alice, isUnrestricted: true }
    expect(buildReadListFilter(scoped, admin)).toBeUndefined()
    expect(recordPassesReadPredicate(scoped, { owner: 'bob' }, admin)).toBe(true)
    expect(createInScope(scoped, { owner: 'bob' }, admin)).toBe(true)
  })
})
