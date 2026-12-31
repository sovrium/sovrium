/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  StorageError,
  StorageService,
  storageObjectNotFound,
  UNATTRIBUTED_BUCKET,
} from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { recordedBucket } from './ops'
import type { Cause } from 'effect'

type Metadata = Effect.Success<ReturnType<Effect.Success<typeof StorageService>['getMetadata']>>

/** A storage whose catalog read answers `outcome`; every other call is a defect. */
const storageAnswering = (outcome: Effect.Effect<Metadata, StorageError>) =>
  StorageService.of({
    fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
    upload: () => Effect.die('unexpected upload'),
    downloadBounded: () => Effect.die('unexpected downloadBounded'),
    delete: () => Effect.die('unexpected delete'),
    deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
    getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
    getMetadata: () => outcome,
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

const META: Metadata = {
  key: 'reports/q3.pdf',
  contentType: 'application/pdf',
  size: 12,
  lastModified: '2026-09-29T10:00:00.000Z',
}

/** Run `recordedBucket` and collect every failure it reported. */
const run = (outcome: Effect.Effect<Metadata, StorageError>) => {
  const reported: { readonly key: string; readonly cause: Cause.Cause<StorageError> }[] = []
  const bucket = Effect.runSync(
    recordedBucket(storageAnswering(outcome), 'reports/q3.pdf', (key, cause) => {
      reported.push({ key, cause })
    }).pipe(withinReach(NEUTRAL_REACH))
  )
  return { bucket, reported }
}

describe('recordedBucket', () => {
  test('returns the bucket the catalog records, and reports nothing', () => {
    const { bucket, reported } = run(Effect.succeed({ ...META, bucket: 'finance' }))
    expect(bucket).toBe('finance')
    expect(reported).toEqual([])
  })

  test('a catalog row with no bucket is unattributed, and reports nothing', () => {
    const { bucket, reported } = run(Effect.succeed(META))
    expect(bucket).toBe(UNATTRIBUTED_BUCKET)
    expect(reported).toEqual([])
  })

  test('no catalog row falls back to unattributed without a report: it is the ordinary case', () => {
    const { bucket, reported } = run(
      Effect.fail(new StorageError({ cause: storageObjectNotFound('reports/q3.pdf') }))
    )
    expect(bucket).toBe(UNATTRIBUTED_BUCKET)
    expect(reported).toEqual([])
  })

  test('a catalog that cannot be read falls back to unattributed, and reports the cause first', () => {
    const outage = new Error('catalog connection refused')
    const { bucket, reported } = run(Effect.fail(new StorageError({ cause: outage })))
    expect(bucket).toBe(UNATTRIBUTED_BUCKET)
    expect(reported.map((entry) => entry.key)).toEqual(['reports/q3.pdf'])
  })
})
