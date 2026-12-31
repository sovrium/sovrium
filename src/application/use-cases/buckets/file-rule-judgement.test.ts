/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageError, StorageService } from '@/application/ports/services/storage-service'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  bucketAdmitsStoredFiles,
  judgeStoredBucketFile,
  judgeStoredBucketFiles,
  storedFileHiddenFrom,
} from './file-rule-judgement'
import { readsFileOfNobody } from './files-of-nobody'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'

/**
 * Whether a stored file is hidden from a caller: what an upload door asks
 * before it answers that a file is stored. No condition reads nothing, the
 * condition decides otherwise, and an outage is never an answer.
 */

const app = { name: 'expense-claims', auth: { strategies: [] } } as unknown as App

const receipts = (narrowed: boolean): Bucket =>
  ({
    name: 'receipts',
    permissions: {
      download: 'authenticated',
      ...(narrowed
        ? {
            fileRules: {
              download: {
                when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' },
              },
            },
          }
        : {}),
    },
  }) as Bucket

type Metadata = ReturnType<Effect.Success<typeof StorageService>['getMetadata']>

/** A catalogue answering every read with `answer`, counting the reads. */
const catalogue = (answer: () => Metadata) => {
  const reads = { metadata: 0 }
  const service = {
    getMetadata: () => {
      reads.metadata += 1
      return answer()
    },
  } as unknown as Effect.Success<typeof StorageService>
  return { reads, service }
}

const storedBy = (uploadedBy: string) => () =>
  Effect.succeed({
    key: 'anna/taxi.pdf',
    contentType: 'application/pdf',
    size: 3,
    lastModified: '2026-11-17T10:00:00.000Z',
    bucket: 'receipts',
    uploadedBy,
  })

const hidden = (bucket: Bucket, storage: Effect.Success<typeof StorageService>) =>
  Effect.runPromiseExit(
    storedFileHiddenFrom({ app, bucket, userId: 'bruno', role: 'member' }, 'anna/taxi.pdf').pipe(
      Effect.provideService(StorageService, storage),
      Effect.provideService(AuthRepository, {} as Effect.Success<typeof AuthRepository>),
      Effect.provideService(
        DataSourceRepository,
        {} as Effect.Success<typeof DataSourceRepository>
      ),
      Effect.provideService(TableRepository, {} as Effect.Success<typeof TableRepository>),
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

describe('storedFileHiddenFrom', () => {
  test('a bucket with no download condition reads nothing and hides nothing', async () => {
    const { reads, service } = catalogue(() => Effect.die('no read without a condition'))
    const exit = await hidden(receipts(false), service)
    expect(exit).toEqual(Exit.succeed(false))
    expect(reads.metadata).toBe(0)
  })

  test('a stored file the condition refuses the caller is hidden', async () => {
    const { service } = catalogue(storedBy('anna'))
    expect(await hidden(receipts(true), service)).toEqual(Exit.succeed(true))
  })

  test('a stored file the condition admits is not hidden', async () => {
    const { service } = catalogue(storedBy('bruno'))
    expect(await hidden(receipts(true), service)).toEqual(Exit.succeed(false))
  })

  test('a storage failure other than an absent file propagates', async () => {
    const { service } = catalogue(() => Effect.fail(new StorageError({ cause: 'disk is down' })))
    const exit = await hidden(receipts(true), service)
    expect(Exit.isFailure(exit)).toBe(true)
  })
})

/** A signed lease in the receipts bucket, beside a receipt. */
const LEASE = 'signature-evidence/requests/r-1/signed.pdf'
const RECEIPT = 'anna/taxi.pdf'

/** What judging both files answers `userId`, and how often their requests were read. */
const judgeBoth = async (
  judge: typeof judgeStoredBucketFiles | typeof bucketAdmitsStoredFiles,
  action: 'download' | 'delete' = 'download'
) => {
  const asked = { requests: 0 }
  const verdicts = await Effect.runPromise(
    judge({ app, bucket: receipts(false), userId: 'bruno', role: 'member' }, action, [
      ...[LEASE, RECEIPT],
    ]).pipe(
      Effect.provideService(StorageService, {} as Effect.Success<typeof StorageService>),
      Effect.provideService(AuthRepository, {} as Effect.Success<typeof AuthRepository>),
      Effect.provideService(
        DataSourceRepository,
        {} as Effect.Success<typeof DataSourceRepository>
      ),
      Effect.provideService(TableRepository, {} as Effect.Success<typeof TableRepository>),
      Effect.provideService(
        AutomationApprovalRepository,
        {} as AutomationApprovalRepository['Service']
      ),
      Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
      Effect.provideService(SignatureRequestRepository, {
        read: () =>
          Effect.sync(() => {
            asked.requests += 1
            return undefined
          }),
      } as unknown as SignatureRequestRepository['Service']),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { verdicts: Object.fromEntries(verdicts), requests: asked.requests }
}

describe('a signing file among the files of a bucket', () => {
  test('follows its request, whatever its bucket admits', async () => {
    const { verdicts, requests } = await judgeBoth(judgeStoredBucketFiles)
    expect(verdicts).toEqual({ [LEASE]: false, [RECEIPT]: true })
    expect(requests).toBe(1)
  })

  test('is removed by no caller, its request not even read', async () => {
    const { verdicts, requests } = await judgeBoth(judgeStoredBucketFiles, 'delete')
    expect(verdicts).toEqual({ [LEASE]: false, [RECEIPT]: true })
    expect(requests).toBe(0)
  })

  test('costs the reader of a record naming it nothing more than any other file', async () => {
    const { verdicts, requests } = await judgeBoth(bucketAdmitsStoredFiles)
    expect(verdicts).toEqual({ [LEASE]: true, [RECEIPT]: true })
    expect(requests).toBe(0)
  })
})

/** An app of two organisations whose plans, on a table they share, may name a leaflet. */
const portal = {
  name: 'portal',
  auth: { strategies: [], organizations: { sharedTables: ['plans'] } },
  tables: [
    {
      id: 1,
      name: 'plans',
      permissions: { read: 'all' },
      fields: [{ id: 1, name: 'leaflet', type: 'single-attachment', bucket: 'receipts' }],
    },
    { id: 2, name: 'projects', fields: [] },
  ],
} as unknown as App

const LEAFLET = 'leaflet.pdf'

/** The records of the shared plans, those of `naming` naming the leaflet. */
const plansNaming = (naming: readonly string[] = []) =>
  ({
    recordsNamingFile: () =>
      Effect.succeed(naming.map((recordId) => ({ tableName: 'plans', recordId }))),
    getRecord: (_session: unknown, _table: string, id: string) =>
      Effect.succeed(id === 'gone' ? null : { id, leaflet: LEAFLET }),
  }) as unknown as Effect.Success<typeof TableRepository>

/** Whether a caller of `reach` may name the leaflet of nobody in a record. */
const namesOfNobody = (
  reach: OrganizationReach,
  { bucket, naming }: { readonly bucket: Bucket; readonly naming?: readonly string[] }
) =>
  Effect.runPromise(
    readsFileOfNobody({ app: portal, bucket, userId: undefined }, 'attach', LEAFLET).pipe(
      Effect.provideService(AuthRepository, {} as Effect.Success<typeof AuthRepository>),
      Effect.provideService(
        DataSourceRepository,
        {} as Effect.Success<typeof DataSourceRepository>
      ),
      Effect.provideService(TableRepository, plansNaming(naming)),
      withinReach(reach)
    )
  )

/** A file of nobody, read by a caller of `reach`; `naming` is the ids of the plans naming it. */
const readsOfNobody = (
  reach: OrganizationReach,
  given: {
    readonly naming?: readonly string[]
    readonly action?: 'download' | 'delete'
    readonly bucket?: Bucket
    readonly throughRecord?: boolean
  } = {}
) => {
  const { action = 'download', bucket = receipts(false) } = given
  const ofNobody = {
    key: LEAFLET,
    contentType: 'application/pdf',
    size: 3,
    lastModified: '2026-12-02T09:00:00.000Z',
    ofNobody: true as const,
  }
  return Effect.runPromise(
    judgeStoredBucketFile(
      { app: portal, bucket, userId: undefined, throughRecord: given.throughRecord },
      action,
      LEAFLET
    ).pipe(
      Effect.provideService(StorageService, catalogue(() => Effect.succeed(ofNobody)).service),
      Effect.provideService(AuthRepository, {} as Effect.Success<typeof AuthRepository>),
      Effect.provideService(
        DataSourceRepository,
        {} as Effect.Success<typeof DataSourceRepository>
      ),
      Effect.provideService(TableRepository, plansNaming(given.naming)),
      Effect.provideService(
        AutomationApprovalRepository,
        {} as AutomationApprovalRepository['Service']
      ),
      Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
      Effect.provideService(
        SignatureRequestRepository,
        {} as SignatureRequestRepository['Service']
      ),
      withinReach(reach)
    )
  )
}

describe('a file of no organisation', () => {
  const nobody = reachOfNobody(portal)
  const holder = { userId: 'anna', role: 'member' as const }

  test('is refused to a member, whatever the bucket admits, and to a visitor', async () => {
    expect(await readsOfNobody(reachOfOrganization(portal, { id: 'org-a', holder }))).toBe(false)
    expect(await readsOfNobody(nobody)).toBe(false)
  })

  test('is opened by a record of a shared table she reads, for reading alone', async () => {
    expect(await readsOfNobody(nobody, { naming: ['gone', 'plan-1'] })).toBe(true)
    expect(await readsOfNobody(nobody, { naming: ['gone'] })).toBe(false)
    expect(await readsOfNobody(nobody, { naming: ['plan-1'], action: 'delete' })).toBe(false)
  })

  test('is opened by a public bucket, a picture and the record she was served', async () => {
    expect(await readsOfNobody(nobody, { bucket: { name: 'site', public: true } as Bucket })).toBe(
      true
    )
    expect(await readsOfNobody(nobody, { bucket: { name: 'avatars' } as Bucket })).toBe(true)
    expect(await readsOfNobody(nobody, { throughRecord: true })).toBe(true)
  })

  test('is changed by staff alone, in a public bucket too', async () => {
    const site = { name: 'site', public: true } as Bucket
    const member = reachOfOrganization(portal, { id: 'org-a', holder })
    expect(await readsOfNobody(member, { bucket: site })).toBe(true)
    expect(await readsOfNobody(member, { bucket: site, action: 'delete' })).toBe(false)
    expect(await readsOfNobody(nobody, { bucket: site, action: 'delete' })).toBe(false)
    expect(await readsOfNobody(reachOfStaff(portal), { bucket: site, action: 'delete' })).toBe(true)
  })

  test('is said to staff as any other', async () => {
    expect(await readsOfNobody(reachOfStaff(portal))).toBe(true)
  })

  test('is named in a record by staff, or where a shared record shows it, public or not', async () => {
    const member = reachOfOrganization(portal, { id: 'org-a', holder })
    for (const bucket of [receipts(false), { ...receipts(false), public: true }]) {
      expect(await namesOfNobody(member, { bucket })).toBe(false)
      expect(await namesOfNobody(member, { bucket, naming: ['plan-1'] })).toBe(true)
      expect(await namesOfNobody(reachOfStaff(portal), { bucket })).toBe(true)
    }
  })
})
