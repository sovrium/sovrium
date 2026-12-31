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
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { resolveAuthorizationCaller } from './authorization-caller'

/** Hugo, a member of the intake group, is the caseworker of one family. */
const hugo = { userRole: 'member', userGroups: ['intake'] as const }

const caseFiles = {
  name: 'case_files',
  permissions: { read: ['member', 'caseworker'], update: ['caseworker', 'group:intake'] },
}

const answersNothing = () => Effect.undefined

/** Repositories answering nothing, but for the roles her assignments give her. */
const repositories = Layer.mergeAll(
  Layer.succeed(DataSourceRepository, {
    fetchUserAccessRoles: () => Effect.succeed(['caseworker']),
    fetchUserAssignments: () => Effect.succeed(['1']),
  } as never),
  Layer.succeed(AuthRepository, new Proxy({}, { get: () => answersNothing }) as never)
)

const callerOn = (table: Readonly<Record<string, unknown>>) =>
  Effect.runPromise(
    resolveAuthorizationCaller(
      { userId: 'hugo' },
      hugo,
      table as never,
      { tables: [table] } as never
    ).pipe(Effect.provide(repositories), withinReach(NEUTRAL_REACH))
  )

describe('resolveAuthorizationCaller', () => {
  test("on a table without row rules, the account's role and groups are the ones that count", async () => {
    const caller = await callerOn(caseFiles)
    expect(caller.effectiveRoles).toEqual(['member', 'group:intake'])
    expect(caller.accountRoles).toEqual(['member', 'group:intake'])
  })

  test('on a table with row rules, a role held on one record counts too', async () => {
    const caller = await callerOn({
      ...caseFiles,
      rowLevelPermissions: {
        read: { when: { field: 'id', operator: 'in', value: '$currentUser.assignments.clients' } },
      },
    })
    expect(caller.effectiveRoles).toEqual(['member', 'group:intake', 'caseworker'])
    expect(caller.accountRoles).toEqual(['member', 'group:intake'])
  })
})
