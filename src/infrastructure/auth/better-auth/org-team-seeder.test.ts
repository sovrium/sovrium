/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `ensureMembership`'s insert resolves a race on the membership unique index.
 *
 * Two concurrent sign-ins or seeds for one person both read "no membership"
 * and both insert, each with a fresh id. Only the `(organization_id, user_id)`
 * unique index can refuse the second row, and the insert has to name it as its
 * conflict target: a bare `ON CONFLICT DO NOTHING` names the primary key, which
 * a fresh id never hits.
 *
 * And "a membership" is one of the app's own organisation: a person who joined
 * a customer organisation first still gets the row her groups hang on.
 */

import { describe, expect, test } from 'bun:test'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { authMembersTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { ensureMembership, ensureOwnerMembership, SOVRIUM_ORGANIZATION_ID } from './org-team-seeder'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { SQL } from 'drizzle-orm'

const conflictTargets: unknown[] = []
const conditions: SQL[] = []

const fakeDb = {
  select: () => ({
    from: () => ({
      where: (condition: SQL) => {
        conditions.push(condition)
        return { limit: async () => [] }
      },
    }),
  }),
  insert: () => ({
    values: () => ({
      onConflictDoNothing: async (config?: { readonly target?: unknown }) => {
        conflictTargets.push(config?.target)
      },
    }),
  }),
}

/** The client the seeder writes through, as far as these two paths reach it. */
const client = fakeDb as unknown as PortableDb

describe('ensureMembership', () => {
  test('names the organisation-and-person unique index as its conflict target', async () => {
    const members = authMembersTable()
    conflictTargets.length = 0
    await ensureMembership(client, 'user-1')
    expect(conflictTargets).toEqual([[members.organizationId, members.userId]])
  })

  test("looks for a membership of the app's own organisation, not of any", async () => {
    conditions.length = 0
    await ensureMembership(client, 'user-1')
    const { params } = new SQLiteDialect().sqlToQuery(conditions[0]!)
    expect(params).toEqual(['user-1', SOVRIUM_ORGANIZATION_ID])
  })

  test('an administrator joining through ensureOwnerMembership takes the same target', async () => {
    const members = authMembersTable()
    conflictTargets.length = 0
    await ensureOwnerMembership(client, 'admin-1')
    expect(conflictTargets).toEqual([[members.organizationId, members.userId]])
  })
})
