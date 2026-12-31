/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { cannotAnswerOf } from './approval-quorum-judgement'
import type { App } from '@/domain/models/app'

/** An app that declares `reviewer`, and the same app once the role is removed. */
const declaring = { auth: { roles: [{ name: 'reviewer', level: 30 }] } } as unknown as App
const removed = { auth: { roles: [] } } as unknown as App

/** Who of one waiting voter, an active account stored as `reviewer`, cannot answer. */
const cannotAnswer = (app: App, organizationId?: string): Promise<readonly string[]> =>
  Effect.runPromise(
    cannotAnswerOf({ id: 'approval-1', approvers: ['reviewer'], organizationId }, app).pipe(
      Effect.map((gone) => [...gone]),
      Effect.provideService(AutomationApprovalRepository, {
        listVoters: () => Effect.succeed([{ userId: 'user-1', decision: null }]),
      } as never),
      Effect.provideService(AuthRepository, {
        getUserRoles: (ids: readonly string[]) =>
          Effect.succeed(new Map(ids.map((id) => [id, 'reviewer']))),
        activeUserIdsOf: (ids: readonly string[]) => Effect.succeed(new Set(ids)),
        colleaguesAmong: (ids: readonly string[]) =>
          Effect.map(
            OrganizationBoundary,
            (reach) =>
              new Set(reach.kind === 'one' && reach.organizationId === 'feldspar' ? ids : [])
          ),
      } as never)
    )
  )

describe('cannotAnswerOf', () => {
  test('a voter holding a role the request names can still answer', async () => {
    expect(await cannotAnswer(declaring)).toEqual([])
  })

  test('once the app no longer declares that role, the voter can no longer answer', async () => {
    expect(await cannotAnswer(removed)).toEqual(['user-1'])
  })

  test('a voter who left the organisation the request belongs to can no longer answer', async () => {
    const serving = { auth: { ...declaring.auth, organizations: {} } } as unknown as App
    expect(await cannotAnswer(serving, 'feldspar')).toEqual([])
    expect(await cannotAnswer(serving, 'moraine')).toEqual(['user-1'])
    expect(await cannotAnswer(serving)).toEqual(['user-1'])
  })
})
