/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Option } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { uploadAdmittedByFileRule } from './file-writes'
import { refuseUnlessOwnerOrAdmin } from './object-ownership-gate'
import { linkAdmittedByFileRule, uploadTargetOf } from './signed-link-conditions'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type { Context } from 'hono'

/** An app whose administrators read what is theirs alone on a passkey's session. */
const app = {
  name: 'rank-tracker',
  auth: { strategies: [{ type: 'emailAndPassword' }], passkeys: { requireForAdmin: true } },
} as unknown as App

const bucket = { name: 'system' } as unknown as Bucket

/** A screenshot the run of an automation took. */
const PICTURE = 'browser-runs/run-1/01-home.png'
const SPELLED_OTHERWISE = 'browser-runs/run-1/01-Home.png'

/** What each door of the files API answers an administrator signed in that way. */
const doorsFor = (signInMethod: UserSession['signInMethod']) => {
  const session = { userId: 'ada', signInMethod } as UserSession
  const c = {
    var: { session },
    json: (_body: unknown, status: number) => new Response(null, { status }),
  } as unknown as Context
  const program = Effect.gen(function* () {
    const link = { app, bucket, path: PICTURE }
    const upload = { app, bucket, session, key: PICTURE, mimeType: 'image/png', replaces: true }
    const second = { app, bucket, action: 'upload', session, key: SPELLED_OTHERWISE } as const
    const spelling = yield* refuseUnlessOwnerOrAdmin(c, second)
    return {
      downloadLink: yield* linkAdmittedByFileRule(c, { ...link, operation: 'download' }),
      uploadLink: yield* uploadTargetOf(c, link),
      replacement: yield* uploadAdmittedByFileRule(upload),
      secondSpelling: spelling?.status,
    }
  })
  return Effect.runPromise(
    program.pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provideService(StorageService, {
        getMetadata: (key: string) => Effect.succeed({ key, contentType: 'image/png' }),
        findOtherSpelling: (key: string) =>
          Effect.succeed(
            key === PICTURE ? Option.none() : Option.some({ key: PICTURE, bucket: 'system' })
          ),
      } as unknown as StorageService['Service']),
      Effect.provideService(AutomationRunRepository, {
        findReadable: () =>
          Effect.succeed({ id: 'run-1', automationName: 'snap', startedByHand: false }),
      } as unknown as AutomationRunRepository['Service']),
      Effect.provideService(AutomationApprovalRepository, {
        listRunApprovers: () => Effect.succeed([]),
      } as unknown as AutomationApprovalRepository['Service']),
      Effect.provideService(AuthRepository, {
        getUserRole: () => Effect.succeed('admin'),
        getUserGroups: () => Effect.succeed([]),
      } as unknown as AuthRepository['Service']),
      Effect.provideService(
        SignatureRequestRepository,
        {} as SignatureRequestRepository['Service']
      ),
      Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
      Effect.provideService(TableRepository, {} as TableRepository['Service'])
    )
  )
}

describe('the doors of the files API, on the screenshot of a run', () => {
  test('answer an administrator on a passkey session as the page of the run does', async () => {
    expect(await doorsFor('passkey')).toEqual({
      downloadLink: true,
      uploadLink: 'taken',
      replacement: true,
      secondSpelling: 409,
    })
  })

  test('answer her as for a file the bucket does not hold on any other session', async () => {
    expect(await doorsFor(null)).toEqual({
      downloadLink: false,
      uploadLink: 'hidden',
      replacement: false,
      secondSpelling: 404,
    })
  })
})
