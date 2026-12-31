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
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { AssetStore } from '@/application/ports/services/asset-store'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { OutboundHttp } from '@/application/ports/services/outbound-http'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import {
  StorageError,
  StorageService,
  UNATTRIBUTED_BUCKET,
  storageObjectTooLarge,
  type BucketBinding,
} from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { stepFileInputs, tallyStepFileInputs } from '../step-file-inputs'
import { resolveFileRef } from './file-ref'
import type { AutomationContext } from '../shared'
import type { App } from '@/domain/models/app'

/** A storage holding `files` by key, recording which bucket each read asked for. */
const fakeStorage = (files: Readonly<Record<string, string>>, catalogued: number | 'none' = 3) => {
  const reads: { key: string; bucket: BucketBinding }[] = []
  const service = StorageService.of({
    fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
    upload: () => Effect.die('unexpected upload'),
    // Every stored read is bounded: an unbounded download is a defect here.
    downloadBounded: (key, bucket, maxBytes) =>
      Effect.suspend(() => {
        reads.push({ key, bucket })
        const bytes = new TextEncoder().encode(files[key] ?? '')
        return bytes.length > maxBytes
          ? Effect.fail(new StorageError({ cause: storageObjectTooLarge(key, maxBytes) }))
          : Effect.succeed(bytes)
      }),
    delete: () => Effect.die('unexpected delete'),
    deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
    getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
    getMetadata: (key) =>
      catalogued === 'none'
        ? Effect.fail(new StorageError({ cause: 'not catalogued' }))
        : Effect.succeed({
            key,
            contentType: 'application/pdf',
            size: catalogued,
            lastModified: '2026-10-07T10:00:00.000Z',
          }),
    list: () => Effect.die('unexpected list'),
    objectIdentity: () => Effect.die('unexpected objectIdentity'),
    hashObject: () => Effect.die('unexpected hashObject'),
    statObject: () => Effect.die('unexpected statObject'),
    findOtherSpelling: () => Effect.succeedNone,
    listPage: () => Effect.die('unexpected listPage'),
    catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
    catalogFacts: () => Effect.die('unexpected catalogFacts'),
    getTotalBytes: Effect.die('unexpected getTotalBytes'),
  })
  return { reads, service }
}

const scope = {
  app: { name: 'app' } as App,
  automation: { name: 'files', id: '1' } as AutomationContext,
  runContext: undefined,
}

const read = (ref: unknown, storage: StorageService['Service'], maxBytes?: number) =>
  Effect.runPromise(
    resolveFileRef({ ref, origin: 'config', prop: 'file' }, scope, maxBytes).pipe(
      Effect.provideService(StorageService, storage),
      Effect.provideService(OutboundHttp, NO_EGRESS),
      // A keyed reference never reads a record; the repositories are never reached.
      Effect.provideService(TableRepository, {} as TableRepository['Service']),
      Effect.provideService(AuthRepository, {} as AuthRepository['Service']),
      Effect.provideService(
        AutomationApprovalRepository,
        {} as AutomationApprovalRepository['Service']
      ),
      Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
      Effect.provideService(
        SignatureRequestRepository,
        {} as SignatureRequestRepository['Service']
      ),
      Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
      Effect.provideService(ServerOrigin, {
        current: Effect.succeed('http://localhost:3000'),
        listening: Effect.succeed('http://localhost:3000'),
      }),
      withinReach(NEUTRAL_REACH)
    )
  )

/** An egress that must not be reached: these references are stored keys and assets. */
const NO_EGRESS = OutboundHttp.of({
  guardedFetch: () => Effect.die('unexpected guardedFetch'),
  fetchRemoteImage: () => Effect.die('unexpected fetchRemoteImage'),
})

describe('resolveFileRef — a step result as a file reference', () => {
  test('a pdf/split part in a bucket is read from that bucket, keeping its filename', async () => {
    const { reads, service } = fakeStorage({ 'abc-statement-1.pdf': 'pdf' })
    const part = {
      key: 'abc-statement-1.pdf',
      bucket: 'library',
      filename: 'statement-1.pdf',
      contentType: 'application/pdf',
      size: 3,
      pages: 2,
    }
    const file = await read(part, service)
    expect(file.filename).toBe('statement-1.pdf')
    expect(reads).toEqual([{ key: 'abc-statement-1.pdf', bucket: 'library' }])
  })

  test('a temporary part, with no bucket, is read as an unattributed file', async () => {
    const { reads, service } = fakeStorage({ 'tmp/automations/x-part-2.pdf': 'pdf' })
    const file = await read(
      { key: 'tmp/automations/x-part-2.pdf', filename: 'part-2.pdf' },
      service
    )
    expect(file.filename).toBe('part-2.pdf')
    expect(reads[0]?.bucket).toBe(UNATTRIBUTED_BUCKET)
  })

  test('a keyed reference with no filename keeps the name its key gives', async () => {
    const { service } = fakeStorage({ 'legal/terms.pdf': 'pdf' })
    expect((await read({ key: 'legal/terms.pdf', bucket: 'library' }, service)).filename).toBe(
      'terms.pdf'
    )
  })
})

describe('resolveFileRef — the size a reference may read', () => {
  test('a file catalogued past 100 MiB is refused before a byte is downloaded', async () => {
    const { reads, service } = fakeStorage({ 'big.pdf': 'pdf' }, 104_857_601)
    await expect(read('big.pdf', service)).rejects.toThrow(
      'file "big.pdf" is larger than the 100 MiB limit a file reference reads'
    )
    expect(reads).toEqual([])
  })

  test('an uncatalogued file is read no further than the cap', async () => {
    const { service } = fakeStorage({ 'tmp/x.pdf': '0123456789' }, 'none')
    await expect(read('tmp/x.pdf', service, 4)).rejects.toThrow('the 4-byte limit')
    expect((await read('tmp/x.pdf', service, 10)).bytes.length).toBe(10)
  })
})

describe('resolveFileRef — a reference from run data', () => {
  test('a stored key the run did not produce is refused before anything is read', async () => {
    const { reads, service } = fakeStorage({ 'payroll/alice.pdf': 'pdf' })
    const outcome = await Effect.runPromise(
      Effect.result(
        resolveFileRef(
          { ref: 'payroll/alice.pdf', origin: 'run-data', prop: 'attachments' },
          scope
        ).pipe(
          Effect.provideService(StorageService, service),
          Effect.provideService(OutboundHttp, NO_EGRESS),
          Effect.provideService(TableRepository, {} as TableRepository['Service']),
          Effect.provideService(AuthRepository, {} as AuthRepository['Service']),
          Effect.provideService(
            AutomationApprovalRepository,
            {} as AutomationApprovalRepository['Service']
          ),
          Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
          Effect.provideService(
            SignatureRequestRepository,
            {} as SignatureRequestRepository['Service']
          ),
          Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
          Effect.provideService(ServerOrigin, {
            current: Effect.succeed('http://localhost:3000'),
            listening: Effect.succeed('http://localhost:3000'),
          })
        )
      ).pipe(withinReach(NEUTRAL_REACH))
    )
    expect(outcome._tag).toBe('Failure')
    if (outcome._tag === 'Failure')
      expect(outcome.failure.message).toContain('attachments from run data')
    expect(reads).toEqual([])
  })
})

describe('resolveFileRef — a { url } that is not a URL', () => {
  test('is refused as a URL that cannot be fetched, and nothing is read from storage', async () => {
    const { reads, service } = fakeStorage({ 'abc-payslip.pdf': 'pdf' })

    const outcome = await read({ url: 'abc-payslip.pdf' }, service).then(
      () => 'read',
      (error: unknown) => String((error as { message?: string }).message ?? error)
    )

    expect(outcome).toContain('URL abc-payslip.pdf could not be fetched')
    expect(reads).toEqual([])
  })
})

describe('resolveFileRef — the standing of a declared asset', () => {
  const store = {
    get: (path: string) =>
      path === 'legal/terms-2026.pdf'
        ? {
            path,
            kind: 'pdf' as const,
            contentType: 'application/pdf',
            bytes: new TextEncoder().encode('%PDF'),
          }
        : undefined,
    realpaths: new Set<string>(),
  }
  const standingOf = (origin: 'config' | 'run-data', runContext: unknown) =>
    Effect.runPromise(
      tallyStepFileInputs(
        resolveFileRef(
          { ref: { asset: 'legal/terms-2026.pdf' }, origin, prop: 'inputs' },
          { ...scope, runContext: runContext as undefined }
        ).pipe(Effect.andThen(stepFileInputs))
      ).pipe(
        Effect.provideService(AssetStore, store),
        Effect.provideService(StorageService, fakeStorage({}).service),
        Effect.provideService(OutboundHttp, NO_EGRESS),
        Effect.provideService(TableRepository, {} as TableRepository['Service']),
        Effect.provideService(AuthRepository, {} as AuthRepository['Service']),
        Effect.provideService(
          AutomationApprovalRepository,
          {} as AutomationApprovalRepository['Service']
        ),
        Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
        Effect.provideService(
          SignatureRequestRepository,
          {} as SignatureRequestRepository['Service']
        ),
        Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
        Effect.provideService(ServerOrigin, {
          current: Effect.succeed('http://localhost:3000'),
          listening: Effect.succeed('http://localhost:3000'),
        }),
        withinReach(NEUTRAL_REACH)
      )
    )
  const runContext = { previousSteps: {}, triggerData: {}, rawAction: {} }

  test('an asset path the configuration writes out counts as the run own bytes', async () => {
    const { inputs } = await standingOf('config', runContext)
    expect(inputs).toEqual([{ label: 'asset "legal/terms-2026.pdf"', carriesRunBytes: true }])
  })

  test('with no run whose authored props say so, it does not', async () => {
    const { inputs } = await standingOf('config', undefined)
    expect(inputs).toEqual([{ label: 'asset "legal/terms-2026.pdf"', carriesRunBytes: false }])
  })
})
