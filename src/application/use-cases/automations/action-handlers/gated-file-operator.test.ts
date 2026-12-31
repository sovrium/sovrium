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
import {
  StorageError,
  StorageService,
  storageKeyTaken,
  storageObjectNotFound,
  UNATTRIBUTED_BUCKET,
} from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { handleFileCompress } from './file/advanced'
import { COMPRESS_MAX_FILES } from './file/compress-sources'
import { handleFileCopy } from './file/ops'
import { gatedFileOperator } from './gated-file-operator'
import { createRunWrittenFiles, RUN_BYTES } from './run-written-files'
import type { ActionHandler, ActionOutcome, AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

/**
 * A destination the overwrite gate found FREE in a hand-started run is written
 * create-only: a file stored there between the gate and the write is kept, and
 * the step answers the gate's refusal. The window is two server statements
 * wide, so it is pinned here, not end to end.
 */

const app: App = { name: 'staff-desk', tables: [] }
const SOURCE = 'handover/rota.txt'
const DESTINATION = 'handover/rota-copy.txt'

/**
 * A run a member started by hand, which staged the source itself: a file no
 * bucket holds is the run's to read only when it wrote it, so the destination
 * gate is what these tests reach.
 */
const handStarted = (): AutomationContext => {
  const writtenFiles = createRunWrittenFiles()
  writtenFiles.record(UNATTRIBUTED_BUCKET, SOURCE, RUN_BYTES)
  return { name: 'copy-rota', id: 'a-1', startedByHand: true, writtenFiles }
}

const notFound = (key: string) => new StorageError({ cause: storageObjectNotFound(key) })

/**
 * A store over one map. `onDownload` runs when the source is read, after the
 * gates and before the write: where a racing writer lands its file.
 */
const raceStore = (objects: Map<string, string>, onDownload: () => void) => {
  const modes: (string | undefined)[] = []
  const layer = Layer.succeed(
    StorageService,
    StorageService.of({
      fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
      upload: (key, content, _mime, target) => {
        const mode = typeof target === 'object' ? target.mode : undefined
        modes.push(mode)
        if (mode === 'create-only' && objects.has(key)) {
          return Effect.fail(new StorageError({ cause: storageKeyTaken(key) }))
        }
        objects.set(key, new TextDecoder().decode(content as Uint8Array))
        return Effect.void
      },
      downloadBounded: (key) =>
        Effect.sync(() => {
          onDownload()
          return new TextEncoder().encode(objects.get(key) ?? '')
        }),
      delete: () => Effect.die('unexpected delete'),
      deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
      getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
      getMetadata: (key) =>
        objects.has(key)
          ? Effect.succeed({ key, contentType: 'text/plain', size: 1, lastModified: '' })
          : Effect.fail(notFound(key)),
      objectIdentity: () => Effect.succeed({ kind: 'none' as const }),
      hashObject: () => Effect.die('unexpected hashObject'),
      statObject: (key) =>
        objects.has(key) ? Effect.succeed({ size: 1 }) : Effect.fail(notFound(key)),
      findOtherSpelling: () => Effect.succeedNone,
      list: () => Effect.die('unexpected list'),
      listPage: () => Effect.die('unexpected listPage'),
      catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
      catalogFacts: () => Effect.die('unexpected catalogFacts'),
      getTotalBytes: Effect.die('unexpected getTotalBytes'),
    })
  )
  return { layer, modes }
}

const runAs = (
  automation: AutomationContext,
  layer: Layer.Layer<StorageService>,
  step: { readonly operator: string; readonly handler: ActionHandler; readonly props: object }
) => {
  const { operator, handler, props } = step
  const declared = gatedFileOperator(operator, handler)(
    { name: operator, type: 'file', operator, props },
    app,
    automation
  )
  // A run with no signed-in starter reads no role, so only the store is provided.
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing; an unprovided tag dies at runtime
  const program = declared as Effect.Effect<
    ActionOutcome,
    never,
    StorageService | OrganizationBoundary
  >
  return Effect.runPromise(program.pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH)))
}

const copyAs = (automation: AutomationContext, layer: Layer.Layer<StorageService>) =>
  runAs(automation, layer, {
    operator: 'copy',
    handler: handleFileCopy,
    props: { sourceKey: SOURCE, destinationKey: DESTINATION },
  })

describe('gatedFileOperator — a destination found free is written create-only', () => {
  test('a file stored at the destination after the gate is kept, and the step is refused', async () => {
    const objects = new Map([[SOURCE, 'rota']])
    const { layer, modes } = raceStore(objects, () => objects.set(DESTINATION, 'someone else'))

    const outcome = await copyAs(handStarted(), layer)

    expect(outcome).toEqual({ status: 'success', output: { error: 'Resource not found' } })
    expect(objects.get(DESTINATION)).toBe('someone else')
    expect(modes).toEqual(['create-only'])
  })

  test('a destination still free is written', async () => {
    const objects = new Map([[SOURCE, 'rota']])
    const { layer, modes } = raceStore(objects, () => undefined)

    const outcome = await copyAs(handStarted(), layer)

    expect(outcome).toMatchObject({ status: 'success', output: { copied: true } })
    expect(objects.get(DESTINATION)).toBe('rota')
    expect(modes).toEqual(['create-only'])
  })

  test('a run nobody started keeps replacing as it always did', async () => {
    const objects = new Map([[SOURCE, 'rota']])
    const { layer, modes } = raceStore(objects, () => objects.set(DESTINATION, 'earlier'))

    const outcome = await copyAs({ name: 'copy-rota', id: 'a-1' }, layer)

    expect(outcome).toMatchObject({ status: 'success', output: { copied: true } })
    expect(objects.get(DESTINATION)).toBe('rota')
    expect(modes).toEqual([undefined])
  })
})

/** Run `operator` on `props` in a run nobody started; the store dies on any call. */
const runUngated = (operator: string, props: Readonly<Record<string, unknown>>) => {
  const declared = gatedFileOperator(operator, () =>
    Effect.succeed<ActionOutcome>({ status: 'success', output: { ran: true } })
  )({ name: operator, type: 'file', operator, props }, app, { name: 'tidy', id: 'a-2' })
  const { layer } = raceStore(new Map(), () => undefined)
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing; an unprovided tag dies at runtime
  const program = declared as Effect.Effect<
    ActionOutcome,
    never,
    StorageService | OrganizationBoundary
  >
  return Effect.runPromise(program.pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH)))
}

describe('gatedFileOperator — signature evidence files are never removed or written over', () => {
  const EVIDENCE = 'signature-evidence/requests/r-1/signed.pdf'
  const run = runUngated

  const REFUSAL = 'signature evidence files are kept by the engine until their retention ends'

  test('a delete of an evidence file fails the step and never runs the handler', async () => {
    for (const key of [EVIDENCE, 'Signature-Evidence/requests/r-1/signed.pdf'])
      expect(await run('delete', { key })).toEqual({ status: 'failure', error: REFUSAL })
  })

  test('a move away from, or a copy or move onto, an evidence key is refused', async () => {
    const refused: ActionOutcome = { status: 'success', output: { error: REFUSAL } }
    expect(await run('move', { sourceKey: EVIDENCE, destinationKey: 'a.pdf' })).toEqual(refused)
    expect(await run('copy', { sourceKey: 'a.pdf', destinationKey: EVIDENCE })).toEqual(refused)
    expect(await run('move', { sourceKey: 'a.pdf', destinationKey: EVIDENCE })).toEqual(refused)
  })

  test('an upload to a path under the evidence namespace is refused', async () => {
    expect(await run('upload', { source: 'data:text/plain,x', path: EVIDENCE })).toEqual({
      status: 'success',
      output: { error: REFUSAL },
    })
  })

  test('the mark of a signature captured on a record is neither removed nor written over', async () => {
    const MARK = 'signature-evidence/0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5a.png'
    expect(await run('delete', { key: MARK })).toEqual({ status: 'failure', error: REFUSAL })
    expect(await run('copy', { sourceKey: 'forged.png', destinationKey: MARK })).toEqual({
      status: 'success',
      output: { error: REFUSAL },
    })
  })

  test('reading an evidence file, or deleting another file, still runs the step', async () => {
    expect(await run('download', { key: EVIDENCE })).toEqual({
      status: 'success',
      output: { ran: true },
    })
    expect(await run('delete', { key: 'reports/old.pdf' })).toEqual({
      status: 'success',
      output: { ran: true },
    })
  })
})

/** Archive `files` in her run, over a store holding her rota and a contract she may not read. */
const compressAs = (files: readonly unknown[]) => {
  const objects = new Map([
    [SOURCE, 'rota'],
    ['contracts/hugo.txt', 'salary'],
  ])
  const reads: string[] = []
  const { layer } = raceStore(objects, () => reads.push('read'))
  return runAs(handStarted(), layer, {
    operator: 'compress',
    handler: handleFileCompress,
    props: { files, destination: 'out.zip' },
  }).then((outcome) => ({ outcome, reads, written: objects.has('out.zip') }))
}

describe('gatedFileOperator — every file of an archived list is judged', () => {
  test('one file her run may not read refuses the archive, however the list names it', async () => {
    const named = [
      'contracts/hugo.txt',
      { key: 'contracts/hugo.txt' },
      { url: '/api/buckets/staff/files/contracts%2Fhugo.txt' },
    ]
    for (const contract of named) {
      expect(await compressAs([SOURCE, contract])).toEqual({
        outcome: { status: 'success', output: { error: 'Resource not found' } },
        reads: [],
        written: false,
      })
    }
  })

  test('a list of files her run wrote is archived', async () => {
    const { outcome, written } = await compressAs([{ key: SOURCE }])
    expect(outcome).toMatchObject({ status: 'success', output: { fileCount: 1 } })
    expect(written).toBe(true)
  })

  test('a list past the ceiling is refused before any of its files is read', async () => {
    const { outcome, reads, written } = await compressAs(
      Array.from({ length: COMPRESS_MAX_FILES + 1 }, () => 'contracts/hugo.txt')
    )
    expect(outcome.output?.['error']).toContain('at most 1000 files')
    expect({ reads, written }).toEqual({ reads: [], written: false })
  })
})
