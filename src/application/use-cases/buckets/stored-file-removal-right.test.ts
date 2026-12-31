/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * "May this person delete this stored file?" answers as `DELETE /api/buckets/…`
 * would: the bucket's `delete`, the uploader where it declares none, then its
 * condition on the file; and no whenever the answer cannot be read.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageError, StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { mayDeleteStoredFile } from './stored-file-removal-right'
import type { App } from '@/domain/models/app'

const own = { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' }

const app = {
  name: 'agency',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [
    { name: 'contracts' },
    { name: 'minutes', permissions: { delete: ['admin'] } },
    {
      name: 'sheets',
      permissions: { delete: 'authenticated', fileRules: { delete: { when: own } } },
    },
    { name: 'sketches', permissions: { delete: 'all' } },
  ],
} as unknown as App

const ROLES: Readonly<Record<string, string>> = { anna: 'member', ben: 'member', claire: 'admin' }

/** Whether `userId` may delete a file Anna stored; `uploadedBy` and the failures vary. */
const answer = (
  userId: string | undefined,
  bucket: string,
  at: { key?: string; uploadedBy?: string | undefined; down?: 'storage' | 'accounts' } = {}
) => {
  const { key = 'bail.pdf', down } = at
  const uploadedBy = 'uploadedBy' in at ? at.uploadedBy : 'anna'
  const facts = { contentType: 'application/pdf', size: 3, uploadedBy }
  const failed = Effect.fail(new StorageError({ cause: 'the disk is down' }))
  const storage = {
    catalogFacts: (keys: readonly string[]) =>
      down === 'storage'
        ? failed
        : Effect.succeed(
            new Map(keys.filter((k) => !k.startsWith('lost')).map((k) => [k, facts] as const))
          ),
    getMetadata: () => Effect.succeed({ key, ...facts }),
  } as unknown as StorageService['Service']
  const auth = {
    getUserRole: (id: string) =>
      down === 'accounts'
        ? Effect.fail(new AuthDatabaseError({ cause: 'the accounts are unreachable' }))
        : Effect.succeed(ROLES[id]),
  } as unknown as AuthRepository['Service']
  return Effect.runPromise(
    mayDeleteStoredFile(app, userId, { key, bucket }).pipe(
      Effect.provideService(StorageService, storage),
      Effect.provideService(AuthRepository, auth),
      Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
      Effect.provideService(TableRepository, {} as TableRepository['Service']),
      Effect.provideService(
        AutomationApprovalRepository,
        {} as AutomationApprovalRepository['Service']
      ),
      Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
      Effect.provideService(
        SignatureRequestRepository,
        {} as SignatureRequestRepository['Service']
      ),
      withinReach(NEUTRAL_REACH)
    )
  )
}

describe('mayDeleteStoredFile', () => {
  test('a bucket that declares no delete: its uploader and an admin, nobody else', async () => {
    expect(await answer('anna', 'contracts')).toBe(true)
    expect(await answer('claire', 'contracts')).toBe(true)
    expect(await answer('ben', 'contracts')).toBe(false)
    expect(await answer(undefined, 'contracts')).toBe(false)
  })

  test('a file nobody is recorded as having stored is an admin’s to delete', async () => {
    expect(await answer('anna', 'contracts', { uploadedBy: undefined })).toBe(false)
    expect(await answer(undefined, 'contracts', { uploadedBy: undefined })).toBe(false)
    expect(await answer('claire', 'contracts', { uploadedBy: undefined })).toBe(true)
  })

  test('a bucket that names a role: that role, whoever stored the file', async () => {
    expect(await answer('anna', 'minutes')).toBe(false)
    expect(await answer('claire', 'minutes')).toBe(true)
  })

  test('a condition is judged on the file', async () => {
    expect(await answer('anna', 'sheets')).toBe(true)
    expect(await answer('ben', 'sheets')).toBe(false)
  })

  test('a bucket open to anybody: a visitor too', async () => {
    expect(await answer(undefined, 'sketches')).toBe(true)
  })

  test('a bucket the app does not declare, a chat upload, a signature’s file, an unlisted file: no', async () => {
    expect(await answer('claire', 'archives')).toBe(false)
    expect(await answer('claire', 'sketches', { key: 'ai-chat/anna/a.pdf' })).toBe(false)
    expect(await answer('claire', 'sketches', { key: 'signature-evidence/r1/a.png' })).toBe(false)
    expect(await answer('claire', 'sketches', { key: 'lost.pdf' })).toBe(false)
  })

  test('an answer that cannot be read is no', async () => {
    expect(await answer('anna', 'contracts', { down: 'storage' })).toBe(false)
    expect(await answer('anna', 'contracts', { down: 'accounts' })).toBe(false)
  })
})
