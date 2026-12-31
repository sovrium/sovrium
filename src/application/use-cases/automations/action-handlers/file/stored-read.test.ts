/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { OutboundHttp } from '@/application/ports/services/outbound-http'
import {
  StorageError,
  StorageService,
  storageObjectNotFound,
  storageObjectTooLarge,
} from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { handleFileCompress, handleFileExtractText, handleFileTransformImage } from './advanced'
import { handleFileDownload, handleFileParseCsv, handleFileUpload } from './file'
import { handleFileCopy, handleFileMove } from './ops'
import { FILE_SOURCE_MAX_BYTES, readStoredSource, resolveSource } from './support'
import { handleFileParseXlsx } from './xlsx'
import type { ActionHandler, ActionOutcome } from '../shared'
import type { App } from '@/domain/models/app'

/**
 * Every `file` action that reads a stored key reads it through the bounded
 * download, at the 100 MiB the `file` actions read, and a file past that limit
 * fails the step by name: nothing ever reads a stored file whole.
 */

const app: App = { name: 'files', tables: [] }
const automation = { name: 'read-files', id: 'automation-id' }

interface Reads {
  readonly caps: number[]
}

/** A store holding `stored` under every key; an unbounded download is a defect. */
const storageHolding = (stored: 'oversized' | 'missing' | Uint8Array, reads: Reads) =>
  Layer.succeed(
    StorageService,
    StorageService.of({
      fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
      upload: () => Effect.void,
      downloadBounded: (key, _bucket, maxBytes) => {
        reads.caps.push(maxBytes)
        if (stored === 'oversized') {
          return Effect.fail(new StorageError({ cause: storageObjectTooLarge(key, maxBytes) }))
        }
        if (stored === 'missing') {
          return Effect.fail(new StorageError({ cause: storageObjectNotFound(key) }))
        }
        return Effect.succeed(stored)
      },
      delete: () => Effect.die('unexpected delete'),
      deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
      getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
      getMetadata: (key) => Effect.fail(new StorageError({ cause: storageObjectNotFound(key) })),
      list: () => Effect.die('unexpected list'),
      objectIdentity: () => Effect.die('unexpected objectIdentity'),
      hashObject: () => Effect.die('unexpected hashObject'),
      statObject: (key) => Effect.fail(new StorageError({ cause: storageObjectNotFound(key) })),
      findOtherSpelling: () => Effect.succeedNone,
      listPage: () => Effect.die('unexpected listPage'),
      catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
      catalogFacts: () => Effect.die('unexpected catalogFacts'),
      getTotalBytes: Effect.die('unexpected getTotalBytes'),
    })
  )

const runHandler = (
  handler: ActionHandler,
  operator: string,
  props: Readonly<Record<string, unknown>>,
  stored: 'oversized' | 'missing' | Uint8Array
): Promise<{ readonly outcome: ActionOutcome; readonly caps: readonly number[] }> => {
  const reads: Reads = { caps: [] }
  const declared = handler({ name: 'step', type: 'file', operator, props }, app, automation)
  // `ActionHandler` declares the union every handler might need; each of these
  // stops at its stored read when that read fails, so only the store is reached.
  // An unprovided tag dies at runtime, so a wrong narrowing fails the test.
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing, see above
  const program = declared as Effect.Effect<
    ActionOutcome,
    never,
    StorageService | OrganizationBoundary
  >
  return Effect.runPromise(
    program.pipe(withinReach(NEUTRAL_REACH), Effect.provide(storageHolding(stored, reads)))
  ).then((outcome) => ({ outcome, caps: reads.caps }))
}

const tooLargeError = (key: string) => `file '${key}' is larger than 100 MiB`

/** The message an outcome reports, whether it is a failed step or an `error` output. */
const messageOf = (outcome: ActionOutcome): unknown =>
  outcome.status === 'failure' ? outcome.error : outcome.output?.['error']

describe('file actions read a stored file only up to the file-action limit', () => {
  const cases: ReadonlyArray<{
    readonly name: string
    readonly handler: ActionHandler
    readonly props: Readonly<Record<string, unknown>>
    readonly key: string
  }> = [
    { name: 'download', handler: handleFileDownload, props: { key: 'in/a.pdf' }, key: 'in/a.pdf' },
    {
      name: 'copy',
      handler: handleFileCopy,
      props: { sourceKey: 'in/a.pdf', destinationKey: 'out/a.pdf' },
      key: 'in/a.pdf',
    },
    {
      name: 'move',
      handler: handleFileMove,
      props: { sourceKey: 'in/a.pdf', destinationKey: 'out/a.pdf' },
      key: 'in/a.pdf',
    },
    {
      name: 'compress',
      handler: handleFileCompress,
      props: { keys: ['in/a.pdf'] },
      key: 'in/a.pdf',
    },
    {
      name: 'extractText',
      handler: handleFileExtractText,
      props: { key: 'in/a.pdf' },
      key: 'in/a.pdf',
    },
    {
      name: 'transformImage',
      handler: handleFileTransformImage,
      props: { key: 'in/a.png', width: 10 },
      key: 'in/a.png',
    },
    { name: 'parseCsv', handler: handleFileParseCsv, props: { key: 'in/a.csv' }, key: 'in/a.csv' },
    {
      name: 'parseXlsx',
      handler: handleFileParseXlsx,
      props: { key: 'in/a.xlsx' },
      key: 'in/a.xlsx',
    },
  ]

  for (const { name, handler, props, key } of cases) {
    test(`${name}: a stored file past the limit fails the step by name`, async () => {
      const { outcome, caps } = await runHandler(handler, name, props, 'oversized')
      expect(caps).toEqual([FILE_SOURCE_MAX_BYTES])
      expect(messageOf(outcome)).toBe(tooLargeError(key))
    })

    test(`${name}: a missing stored file still reads as not found`, async () => {
      const { outcome } = await runHandler(handler, name, props, 'missing')
      expect(messageOf(outcome)).toBe(`file not found: ${key}`)
    })
  }
})

/** An egress that must not be reached: a stored key is read from storage only. */
const NO_EGRESS = OutboundHttp.of({
  guardedFetch: () => Effect.die('unexpected guardedFetch'),
  fetchRemoteImage: () => Effect.die('unexpected fetchRemoteImage'),
})

/** `readStoredSource` of one key against a store holding `stored`, with the caps it read at. */
const read = (stored: 'oversized' | 'missing' | Uint8Array) => {
  const reads: Reads = { caps: [] }
  return Effect.runPromise(
    Effect.result(readStoredSource('in/a.pdf')).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provide(storageHolding(stored, reads))
    )
  ).then((result) => ({ result, caps: reads.caps }))
}

/** `resolveSource` of one stored key against a store holding `stored`, with the caps it read at. */
const resolve = (stored: 'oversized' | 'missing' | Uint8Array) => {
  const reads: Reads = { caps: [] }
  return Effect.runPromise(
    Effect.result(resolveSource('in/a.pdf')).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provide(storageHolding(stored, reads)),
      // A storage key never reaches the network.
      Effect.provideService(OutboundHttp, NO_EGRESS)
    )
  ).then((result) => ({ result, caps: reads.caps }))
}

describe('readStoredSource', () => {
  test('answers the bytes of a file within the limit', async () => {
    const { result, caps } = await read(new Uint8Array([1, 2, 3]))
    expect(caps).toEqual([FILE_SOURCE_MAX_BYTES])
    expect(result._tag === 'Success' && [...result.success]).toEqual([1, 2, 3])
  })

  test('tells a file past the limit apart from a missing one', async () => {
    const over = await read('oversized')
    const missing = await read('missing')
    expect(over.result._tag === 'Failure' && over.result.failure._tag).toBe(
      'StoredSourceTooLargeError'
    )
    expect(over.result._tag === 'Failure' && over.result.failure.message).toBe(
      tooLargeError('in/a.pdf')
    )
    expect(missing.result._tag === 'Failure' && missing.result.failure._tag).toBe(
      'StoredSourceUnreadableError'
    )
  })
})

describe('resolveSource reads a stored key within the limit', () => {
  test('a stored file past the limit fails rather than reading as empty bytes', async () => {
    const { result, caps } = await resolve('oversized')
    expect(caps).toEqual([FILE_SOURCE_MAX_BYTES])
    expect(result._tag === 'Failure' && result.failure._tag).toBe('StoredSourceTooLargeError')
  })

  test('a missing stored key still resolves to empty bytes', async () => {
    const { result } = await resolve('missing')
    expect(result._tag === 'Success' && result.success.bytes.length).toBe(0)
  })

  test('upload of a stored file past the limit fails the step by name', async () => {
    const { outcome } = await runHandler(
      handleFileUpload,
      'upload',
      { source: 'in/a.pdf', path: 'out/a.pdf' },
      'oversized'
    )
    expect(messageOf(outcome)).toBe(tooLargeError('in/a.pdf'))
  })
})

const MIB = 1_048_576

interface Sized {
  /** The bytes the file really holds, which the read is held against. */
  readonly size: number
  /** What the store reports for it before the read: `undefined` when it cannot say. */
  readonly reported?: number
}

/** A store holding a file of each declared size, recording every cap a read named. */
const storageSized = (files: Readonly<Record<string, Sized>>, reads: Reads) =>
  Layer.succeed(
    StorageService,
    StorageService.of({
      fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
      upload: () => Effect.void,
      downloadBounded: (key, _bucket, maxBytes) => {
        reads.caps.push(maxBytes)
        const file = files[key]
        if (file === undefined) {
          return Effect.fail(new StorageError({ cause: storageObjectNotFound(key) }))
        }
        return file.size > maxBytes
          ? Effect.fail(new StorageError({ cause: storageObjectTooLarge(key, maxBytes) }))
          : Effect.succeed(new Uint8Array(file.size))
      },
      delete: () => Effect.die('unexpected delete'),
      deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
      getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
      getMetadata: (key) => Effect.fail(new StorageError({ cause: storageObjectNotFound(key) })),
      list: () => Effect.die('unexpected list'),
      objectIdentity: () => Effect.die('unexpected objectIdentity'),
      hashObject: () => Effect.die('unexpected hashObject'),
      statObject: (key) => {
        const reported = files[key]?.reported
        return reported === undefined
          ? Effect.fail(new StorageError({ cause: storageObjectNotFound(key) }))
          : Effect.succeed({ size: reported })
      },
      findOtherSpelling: () => Effect.succeedNone,
      listPage: () => Effect.die('unexpected listPage'),
      catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
      catalogFacts: () => Effect.die('unexpected catalogFacts'),
      getTotalBytes: Effect.die('unexpected getTotalBytes'),
    })
  )

const compress = (files: Readonly<Record<string, Sized>>) => {
  const reads: Reads = { caps: [] }
  const declared = handleFileCompress(
    {
      name: 'step',
      type: 'file',
      operator: 'compress',
      props: { keys: Object.keys(files), destination: 'out/a.zip' },
    },
    app,
    automation
  )
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing, as `runHandler`
  const program = declared as Effect.Effect<
    ActionOutcome,
    never,
    StorageService | OrganizationBoundary
  >
  return Effect.runPromise(
    program.pipe(withinReach(NEUTRAL_REACH), Effect.provide(storageSized(files, reads)))
  ).then((outcome) => ({ outcome, caps: reads.caps }))
}

const TOTAL_TOO_LARGE = 'the files to compress are larger than 100 MiB in total'

describe('compress reads at most 100 MiB across all its files', () => {
  test('files the store sizes past the limit together are refused before any is read', async () => {
    const { outcome, caps } = await compress({
      'in/a.bin': { size: 60 * MIB, reported: 60 * MIB },
      'in/b.bin': { size: 60 * MIB, reported: 60 * MIB },
    })
    expect(caps).toEqual([])
    expect(messageOf(outcome)).toBe(TOTAL_TOO_LARGE)
  })

  test('a file the store cannot size is read no further than what the limit leaves', async () => {
    const { outcome, caps } = await compress({
      'in/a.bin': { size: 60 * MIB },
      'in/b.bin': { size: 60 * MIB },
    })
    expect(caps).toEqual([FILE_SOURCE_MAX_BYTES, FILE_SOURCE_MAX_BYTES - 60 * MIB])
    expect(messageOf(outcome)).toBe(TOTAL_TOO_LARGE)
  })

  test('a file larger than the store reported is still held to what the limit leaves', async () => {
    const { outcome, caps } = await compress({
      'in/a.bin': { size: 1, reported: 1 },
      'in/b.bin': { size: 100 * MIB, reported: 1 },
    })
    expect(caps).toEqual([FILE_SOURCE_MAX_BYTES, FILE_SOURCE_MAX_BYTES - 1])
    expect(messageOf(outcome)).toBe(TOTAL_TOO_LARGE)
  })

  test('files within the limit together are compressed', async () => {
    const { outcome, caps } = await compress({
      'in/a.bin': { size: 1, reported: 1 },
      'in/b.bin': { size: 1, reported: 1 },
    })
    expect(caps).toEqual([FILE_SOURCE_MAX_BYTES, FILE_SOURCE_MAX_BYTES - 1])
    expect(outcome.status === 'success' && outcome.output?.['fileCount']).toBe(2)
  })
})
