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
import { withinReach } from '@/application/ports/services/organization-boundary'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { chainLeafKey } from '@/domain/models/app/tables/row-rule-chain-service'
import { withHeldFields } from '@/domain/models/app/tables/row-rule-held-fields-service'
import {
  accountStandingOf,
  liveReadRuleOf,
  readRuleOf,
  subscriptionGrantOf,
} from './subscription-grant'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App, Table } from '@/domain/models/app'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/**
 * A request carrying no header at all: a browser's, with no API key, reached
 * outside a server, so it published no services and its environment is the
 * process's own.
 */
const browserRequest = {
  req: { header: () => undefined },
  get: () => undefined,
} as unknown as Context

/** The synthetic principal of a signed-out visitor: a user id, and no session id. */
const visitor = {
  userId: GUEST_USER_ID,
  expiresAt: new Date(0),
  token: '',
  ipAddress: null,
  userAgent: null,
} as unknown as UserSession

/** A signed-in password session, opened through no identity provider. */
const member = {
  id: 'emma-session',
  userId: 'emma',
  token: 'token',
  expiresAt: new Date(0),
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ipAddress: null,
  userAgent: null,
  impersonatedBy: null,
  activeOrganizationId: null,
  signInMethod: null,
} satisfies UserSession

const withoutAuth = { name: 'live-refresh-no-auth', tables: [] } as unknown as App
const withPasswords = {
  name: 'live-refresh-passwords',
  tables: [],
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as unknown as App

describe('accountStandingOf — what an open stream is judged by at each change', () => {
  test('a signed-out visitor holds no session, so nothing judges her stream', () => {
    // The providers read from the environment always yield limits, even for an
    // app that declares no auth; a visitor has no session row for them to find,
    // so she is not judged at all.
    expect(accountStandingOf(browserRequest, visitor, withoutAuth)).toBeUndefined()
    expect(accountStandingOf(browserRequest, visitor, withPasswords)).toBeUndefined()
  })

  test('a signed-in session is still judged, so one whose provider is off loses its stream', () => {
    expect(accountStandingOf(browserRequest, member, withPasswords)).toBeTypeOf('function')
  })
})

describe('readRuleOf — a changed row under a rule on a field holding several values', () => {
  const table = {
    id: 1,
    name: 'submissions',
    fields: [{ id: 1, name: 'reviewers', type: 'user', allowMultiple: true }],
    rowLevelPermissions: {
      read: { when: { field: 'reviewers', operator: 'neq', value: '$currentUser.id' } },
    },
  } as unknown as Table
  const current = withHeldFields(
    {
      userId: 'emma',
      email: undefined,
      role: 'member',
      isUnrestricted: false,
      assignments: new Map(),
    },
    table,
    { tables: [table] }
  )
  const grant = {
    guard: { current, effectiveRoles: ['member'] },
    rows: { kind: 'every-row' },
    reach: NEUTRAL_REACH,
  } as unknown as Parameters<typeof readRuleOf>[1]

  test('is delivered when it names others only, on both engines’ stored forms', () => {
    const lists = [['noah'], '["noah"]', ['noah', 'emma'], '["noah","emma"]', []]
    const reads = readRuleOf(table, grant)
    expect(lists.map((reviewers) => reads?.({ id: 1, reviewers }))).toEqual([
      ...[true, true],
      ...[false, false, false],
    ])
  })
})

/** Diary entries carrying labels, read under `when`. */
const tableRuledBy = (when: unknown) =>
  ({
    id: 1,
    name: 'entries',
    fields: [
      { id: 1, name: 'status', type: 'single-line-text' },
      {
        id: 2,
        name: 'labels',
        type: 'relationship',
        relatedTable: 'labels',
        relationType: 'many-to-many',
      },
    ],
    rowLevelPermissions: { read: { when } },
  }) as unknown as Table

describe('liveReadRuleOf — an open connection under a rule comparing links', () => {
  const linked = { field: 'labels', operator: 'neq', value: 1 } as const
  const open = { field: 'status', operator: 'eq', value: 'open' } as const
  const grantOn = (table: Table) =>
    ({
      guard: {
        current: withHeldFields(
          {
            userId: 'emma',
            email: undefined,
            role: 'member',
            isUnrestricted: false,
            assignments: new Map(),
            chainMatches: new Map([[chainLeafKey(linked), [7]]]),
          },
          table,
          { tables: [table] }
        ),
        effectiveRoles: ['member'],
      },
      rows: { kind: 'every-row' },
      reach: NEUTRAL_REACH,
    }) as unknown as Parameters<typeof readRuleOf>[1]

  test('a record its links admitted at the handshake is not delivered on that verdict', () => {
    const table = tableRuledBy(linked)
    expect(readRuleOf(table, grantOn(table))?.({ id: 7 })).toBe(true)
    expect(liveReadRuleOf(table, grantOn(table))?.({ id: 7 })).toBe(false)
  })

  test('another branch of the rule still delivers it', () => {
    const table = tableRuledBy({ logic: 'or', conditions: [linked, open] })
    const reads = liveReadRuleOf(table, grantOn(table))
    expect(reads?.({ id: 7, status: 'open' })).toBe(true)
    expect(reads?.({ id: 7, status: 'closed' })).toBe(false)
  })
})

describe('subscriptionGrantOf — the rows looked up for the read rule', () => {
  const crews = {
    id: 1,
    name: 'crews',
    fields: [{ id: 1, name: 'members', type: 'user', allowMultiple: true }],
    permissions: { read: 'all' },
    rowLevelPermissions: {
      read: { when: { field: 'members', operator: 'contains', value: '$currentUser.id' } },
    },
  } as unknown as Table
  const app = {
    name: 'harbour',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [crews],
  } as unknown as App

  /** The grant's fingerprint while the crews in `ids` list her. */
  const fingerprintListedOn = async (ids: readonly number[]) => {
    const ports = Layer.mergeAll(
      Layer.succeed(AuthRepository, {
        findUserEmailById: () => Effect.succeed('emma@example.com'),
      } as unknown as AuthRepository['Service']),
      Layer.succeed(DataSourceRepository, {
        fetchUserAssignments: () => Effect.succeed([]),
        fetchUserAccessRoles: () => Effect.succeed([]),
        fetchUserListHolders: () => Effect.succeed(ids),
      } as unknown as DataSourceRepository['Service'])
    )
    const caller = { userRole: 'member', userGroups: [] }
    const { fingerprint } = await Effect.runPromise(
      subscriptionGrantOf(member, caller, { table: crews, app }).pipe(
        Effect.provide(ports as unknown as Layer.Layer<RequestServices>),
        withinReach(NEUTRAL_REACH)
      )
    )
    return fingerprint
  }

  test('a list that no longer names her makes it another grant, so the connection reopens', async () => {
    const listed = await fingerprintListedOn([3, 7])
    expect(await fingerprintListedOn([7, 3])).toBe(listed)
    expect(await fingerprintListedOn([3])).not.toBe(listed)
    expect(await fingerprintListedOn([])).not.toBe(listed)
  })
})
