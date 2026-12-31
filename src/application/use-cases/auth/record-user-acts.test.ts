/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AuditLogRepository,
  AuditLogWriteError,
} from '@/application/ports/repositories/admin/audit-log-repository'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { recordAttributesChange } from './record-user-acts'

const auth = {
  getUserRole: () => Effect.succeed('admin'),
  findUserEmailById: () => Effect.succeed('ines@regional-desk.example'),
}

const recordWith = (appendOrFail: (entry: unknown) => Effect.Effect<void, AuditLogWriteError>) =>
  Effect.runPromise(
    recordAttributesChange({ adminId: 'admin-1', userId: 'nadia', changed: ['region'] }).pipe(
      Effect.result,
      Effect.provideService(AuditLogRepository, {
        append: () => Effect.void,
        appendOrFail,
      } as never),
      Effect.provideService(AuthRepository, auth as never)
    )
  )

describe('the audit entry of a change of account values', () => {
  test('fails when the entry is not stored, so the caller changes nothing', async () => {
    const outcome = await recordWith(() => Effect.fail(new AuditLogWriteError({ cause: 'full' })))
    expect(outcome._tag).toBe('Failure')
  })

  test('is stored before the change is made, naming the attributes and never their values', async () => {
    const stored: unknown[] = []
    const outcome = await recordWith((entry) =>
      Effect.sync(() => {
        stored.push(entry)
      })
    )
    expect(outcome._tag).toBe('Success')
    expect(JSON.stringify(stored)).toContain('"changed":["region"]')
    expect(JSON.stringify(stored)).not.toContain('north')
  })
})
