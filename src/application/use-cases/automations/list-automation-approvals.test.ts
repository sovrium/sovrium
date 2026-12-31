/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { isPersistedApprover } from '@/domain/models/app/automations/actions/approval/approver-validation'
import { loadApprovalCaller } from './list-automation-approvals'
import type { App } from '@/domain/models/app'

/** An app that declares `reviewer`, and the same app once the role is removed. */
const declaring = { auth: { roles: [{ name: 'reviewer', level: 30 }] } } as unknown as App
const removed = { auth: { roles: [] } } as unknown as App

/** Whether an account stored as `reviewer` may decide a request persisted for `reviewer`. */
const decides = (app: App): Promise<boolean> =>
  Effect.runPromise(
    loadApprovalCaller('user-1', app).pipe(
      Effect.map((caller) => isPersistedApprover(['reviewer'], caller, app)),
      Effect.provideService(AuthRepository, {
        getUserRole: () => Effect.succeed('reviewer'),
      } as never)
    )
  )

describe('loadApprovalCaller', () => {
  test('a role the app declares decides a request that names it', async () => {
    expect(await decides(declaring)).toBe(true)
  })

  test('once the app no longer declares the role, the request it names is not hers to decide', async () => {
    expect(await decides(removed)).toBe(false)
  })
})
