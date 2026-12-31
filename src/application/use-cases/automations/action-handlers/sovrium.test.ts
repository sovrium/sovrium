/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  StorageError,
  StorageService,
  storageObjectNotFound,
  UNATTRIBUTED_BUCKET,
} from '@/application/ports/services/storage-service'
import { handleSovriumValidateBundle } from './sovrium'
import type { ActionOutcome } from './shared'
import type { BucketBinding } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'

/**
 * `sovrium/validateBundle { objectKey }` — the stored object is sized by the
 * OBJECT STORE before a byte is downloaded, with no catalog row required.
 *
 * Unit tests because the ORDER is invisible end to end: downloading first and
 * measuring after would print the same « larger than 100 MiB » the oversized
 * E2E spec reads. Here each download is recorded.
 */

const KEY = 'deployments/crm/r2.tar.gz'
const MIB = 1024 * 1024

const app: App = { name: 'bundle-intake-app', tables: [] }
const automation = { name: 'check-stored', id: 'automation-id' }

/** A storage whose store answers `size` for every key, recording each download. */
const storageSizing = (size: Effect.Effect<{ readonly size: number }, StorageError>) => {
  const downloads: { readonly key: string; readonly bucket: BucketBinding }[] = []
  const layer = Layer.succeed(
    StorageService,
    StorageService.of({
      fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
      upload: () => Effect.die('unexpected upload'),
      downloadBounded: (key, bucket) => {
        downloads.push({ key, bucket })
        return Effect.succeed(new TextEncoder().encode('release notes, not an archive'))
      },
      delete: () => Effect.die('unexpected delete'),
      deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
      getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
      getMetadata: () => Effect.die('the catalog must not be read for an unattributed object'),
      objectIdentity: () => Effect.succeed({ kind: 'none' as const }),
      hashObject: () => Effect.die('unexpected hashObject'),
      statObject: () => size,
      findOtherSpelling: () => Effect.succeedNone,
      list: () => Effect.die('unexpected list'),
      listPage: () => Effect.die('unexpected listPage'),
      catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
      catalogFacts: () => Effect.die('unexpected catalogFacts'),
      getTotalBytes: Effect.die('unexpected getTotalBytes'),
    })
  )
  return { layer, downloads }
}

const validateStored = (storage: Layer.Layer<StorageService>): Promise<ActionOutcome> => {
  const declared = handleSovriumValidateBundle(
    { name: 'checkBundle', type: 'sovrium', operator: 'validateBundle', props: { objectKey: KEY } },
    app,
    automation
  )
  // `ActionHandler` declares the union every handler might need; this one
  // reaches `StorageService` alone. An unprovided tag dies at runtime, so a
  // wrong narrowing fails the test rather than passing it quietly.
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing, see above
  const program = declared as Effect.Effect<ActionOutcome, never, StorageService>
  return Effect.runPromise(program.pipe(Effect.provide(storage)))
}

describe('sovrium/validateBundle — a stored object is sized by the store before it is downloaded', () => {
  test('an object the store reports over 100 MiB fails naming the key, and is never downloaded', async () => {
    const storage = storageSizing(Effect.succeed({ size: 101 * MIB }))
    const outcome = await validateStored(storage.layer)
    expect(outcome).toEqual({
      status: 'failure',
      error: `sovrium.validateBundle: the object at "${KEY}" is larger than 100 MiB`,
    })
    expect(storage.downloads).toEqual([])
  })

  test('nothing stored under the key fails naming it, and nothing is downloaded', async () => {
    const storage = storageSizing(
      Effect.fail(new StorageError({ cause: storageObjectNotFound(KEY) }))
    )
    const outcome = await validateStored(storage.layer)
    expect(outcome.error).toBe(`sovrium.validateBundle: no object could be read at "${KEY}"`)
    expect(storage.downloads).toEqual([])
  })

  test('a store that reports no size fails naming the key, and never falls through to a download', async () => {
    const storage = storageSizing(
      Effect.fail(new StorageError({ cause: `the store reported no size for ${KEY}` }))
    )
    const outcome = await validateStored(storage.layer)
    expect(outcome.status).toBe('failure')
    expect(outcome.error).toContain(KEY)
    expect(storage.downloads).toEqual([])
  })

  test('an object within the cap is downloaded unattributed and judged, with no catalog row required', async () => {
    const storage = storageSizing(Effect.succeed({ size: 29 }))
    const outcome = await validateStored(storage.layer)
    expect(storage.downloads).toEqual([{ key: KEY, bucket: UNATTRIBUTED_BUCKET }])
    expect(outcome.status).toBe('success')
    expect(outcome.output?.['valid']).toBe(false)
  })
})
