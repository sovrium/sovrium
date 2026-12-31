/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { InstanceSupervisor } from '@/application/ports/services/instance-supervisor'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  StorageError,
  StorageService,
  storageKeyTaken,
  storageObjectNotFound,
  UNATTRIBUTED_BUCKET,
} from '@/application/ports/services/storage-service'
import { SOVRIUM_HOST_ACTIONS_VAR } from '@/domain/models/process-env/host-actions'
import { handleInstanceBackup, handleInstanceLogs } from './instance'
import { handleInstanceApply } from './instance-apply'
import type { ActionOutcome } from './shared'
import type { BucketBinding } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'

/**
 * `instance/apply { bundle: { objectKey } }` — the stored bundle is sized by
 * the OBJECT STORE before a byte is downloaded.
 *
 * These are unit tests because the ORDER is not observable end to end: a
 * handler that downloaded first and measured after would produce the same
 * « larger than 100 MiB » message the oversized E2E specs read. Here the
 * download is recorded, so "refused before download" is a fact the test sees.
 * And no catalog read is made at all: the control plane wrote the bundle into
 * the store this app shares with it, so this app's catalog has no row for it.
 */

/** The host's environment with host actions switched on, as every run here needs. */
const withHostActions = Effect.provideService(ProcessEnv, {
  ...process.env,
  [SOVRIUM_HOST_ACTIONS_VAR]: '1',
})

const KEY = 'deployments/crm/r4.tar.gz'
const MIB = 1024 * 1024

const app: App = { name: 'fleet-node', tables: [] }
const automation = { name: 'apply-stored', id: 'automation-id' }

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
        return Effect.succeed(new TextEncoder().encode('not a gzip'))
      },
      delete: () => Effect.die('unexpected delete'),
      deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
      getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
      getMetadata: () => Effect.die('the catalog must not be read for an unattributed bundle'),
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

/** Nothing may reach the host while the bundle is being read. */
const untouchedService = InstanceSupervisor.of({
  status: () => Effect.die('unexpected status'),
  control: () => Effect.die('unexpected control'),
  readBundleEntries: () => Effect.die('unexpected readBundleEntries'),
  readRelease: () => Effect.die('unexpected readRelease'),
  writeRelease: () => Effect.die('unexpected writeRelease'),
  rollbackRelease: () => Effect.die('unexpected rollbackRelease'),
  removeRelease: () => Effect.die('unexpected removeRelease'),
  probe: () => Effect.die('unexpected probe'),
  logs: () => Effect.die('unexpected logs'),
  crashJournal: () => Effect.die('unexpected crashJournal'),
  backup: () => Effect.die('unexpected backup'),
  restore: () => Effect.die('unexpected restore'),
  seed: () => Effect.die('unexpected seed'),
  usage: () => Effect.die('unexpected usage'),
  releaseEngine: () => Effect.die('unexpected releaseEngine'),
  enginePath: () => Effect.die('unexpected enginePath'),
  installEngine: () => Effect.die('unexpected installEngine'),
  adoptRunningEngine: Effect.die('unexpected adoptRunningEngine'),
  pruneEngines: () => Effect.die('unexpected pruneEngines'),
})

const untouchedHost = Layer.succeed(InstanceSupervisor, untouchedService)

const applyStored = (storage: Layer.Layer<StorageService>): Promise<ActionOutcome> => {
  const declared = handleInstanceApply(
    {
      name: 'release',
      type: 'instance',
      operator: 'apply',
      props: {
        slug: 'crm',
        revision: 'r4',
        bundle: { objectKey: KEY },
        signature: { keyId: 'cloud-2026', algorithm: 'ed25519', value: 'c2lnbmF0dXJl' },
        env: {},
      },
    },
    app,
    automation
  )
  // `ActionHandler` declares the union every handler might need; the stub
  // provides the two ports `apply` reaches. An unprovided tag dies at runtime,
  // so a wrong narrowing fails the test rather than passing it quietly.
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing, see above
  const program = declared as Effect.Effect<
    ActionOutcome,
    never,
    StorageService | InstanceSupervisor
  >
  return Effect.runPromise(
    program.pipe(Effect.provide(Layer.merge(storage, untouchedHost)), withHostActions)
  )
}

describe('instance/apply — a stored bundle is sized by the store before it is downloaded', () => {
  test('an object the store reports over 100 MiB is refused, and never downloaded', async () => {
    const storage = storageSizing(Effect.succeed({ size: 101 * MIB }))
    const outcome = await applyStored(storage.layer)
    expect(outcome).toMatchObject({ status: 'failure', retryable: false })
    expect(outcome.error).toBe(
      'instance: the bundle is larger than 100 MiB, the most a bundle may weigh'
    )
    expect(storage.downloads).toEqual([])
  })

  test('nothing stored under the key fails naming the key, and nothing is downloaded', async () => {
    const storage = storageSizing(
      Effect.fail(new StorageError({ cause: storageObjectNotFound(KEY) }))
    )
    const outcome = await applyStored(storage.layer)
    expect(outcome.status).toBe('failure')
    expect(outcome.error).toContain(KEY)
    expect(storage.downloads).toEqual([])
  })

  test('a store that reports no size fails naming the key, and never falls through to a download', async () => {
    const storage = storageSizing(
      Effect.fail(new StorageError({ cause: `the store reported no size for ${KEY}` }))
    )
    const outcome = await applyStored(storage.layer)
    expect(outcome.status).toBe('failure')
    expect(outcome.error).toContain(KEY)
    expect(storage.downloads).toEqual([])
  })

  test('an object within the cap is downloaded unattributed, with no catalog row required', async () => {
    const storage = storageSizing(Effect.succeed({ size: 10 }))
    const outcome = await applyStored(storage.layer)
    expect(storage.downloads).toEqual([{ key: KEY, bucket: UNATTRIBUTED_BUCKET }])
    // The bytes were read and judged: the next check (gzip) is the one that refuses.
    expect(outcome.error).toBe('instance: the bundle is not a tar.gz archive')
  })

  test('exactly 100 MiB is within the cap', async () => {
    const storage = storageSizing(Effect.succeed({ size: 100 * MIB }))
    await applyStored(storage.layer)
    expect(storage.downloads).toHaveLength(1)
  })
})

/**
 * `instance/logs` re-checks `unit` in the handler: a code action calling
 * `context.actions.instance.logs` or a templated prop reaches it undecoded, so
 * the config-read refusal alone would let any value through to the host.
 */
describe('instance/logs — the unit a step names', () => {
  type LogsOptions = Parameters<typeof untouchedService.logs>[1]

  const readLogs = (props: Readonly<Record<string, unknown>>) => {
    const calls: LogsOptions[] = []
    const host = Layer.succeed(
      InstanceSupervisor,
      InstanceSupervisor.of({
        ...untouchedService,
        logs: (_slug, options) => {
          calls.push(options)
          return Effect.succeed(['a journal line'])
        },
      })
    )
    const declared = handleInstanceLogs(
      { name: 'read', type: 'instance', operator: 'logs', props: { slug: 'crm', ...props } },
      app,
      automation
    )
    // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing, as in applyStored
    const program = declared as Effect.Effect<ActionOutcome, never, InstanceSupervisor>
    return Effect.runPromise(program.pipe(Effect.provide(host), withHostActions)).then(
      (outcome) => ({
        outcome,
        calls,
      })
    )
  }

  test('a step naming no unit reads the app unit', async () => {
    const { outcome, calls } = await readLogs({})
    expect(outcome).toMatchObject({ status: 'success', output: { slug: 'crm' } })
    expect(calls).toEqual([{ lines: 100, unit: 'app' }])
  })

  test('each of the five words reaches the host as named', async () => {
    const reads = await Promise.all(
      (['app', 'seed', 'backup', 'restore', 'proxy'] as const).map((unit) =>
        readLogs({ unit, lines: 5 })
      )
    )
    expect(reads.flatMap(({ calls }) => calls.map((call) => call.unit))).toEqual([
      'app',
      'seed',
      'backup',
      'restore',
      'proxy',
    ])
  })

  test.each([['socket'], ['sovrium-app@crm.service'], ['{{trigger.unit}}'], [''], [3]])(
    'an undecoded unit %p is refused before the host is asked',
    async (unit) => {
      const { outcome, calls } = await readLogs({ unit })
      expect(outcome).toMatchObject({ status: 'failure', retryable: false })
      expect(outcome.error).toBe(
        `instance: unit must be one of app, seed, backup, restore, proxy (got "${String(unit)}")`
      )
      expect(calls).toEqual([])
    }
  )
})

const OBJECT_KEY = 'backups/crm/2026-10-17.tar.gz'

/** A store over one map, recording each write with its mode. */
const recordingStore = (objects: Map<string, string>) => {
  const writes: { readonly key: string; readonly mode: string | undefined }[] = []
  const layer = Layer.succeed(
    StorageService,
    StorageService.of({
      fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
      upload: (key, content, _mime, target) => {
        const mode = typeof target === 'object' ? target.mode : undefined
        if (mode === 'create-only' && objects.has(key)) {
          return Effect.fail(new StorageError({ cause: storageKeyTaken(key) }))
        }
        writes.push({ key, mode })
        objects.set(key, new TextDecoder().decode(content as Uint8Array))
        return Effect.void
      },
      downloadBounded: () => Effect.die('unexpected downloadBounded'),
      delete: () => Effect.die('unexpected delete'),
      deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
      getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
      getMetadata: (key) =>
        objects.has(key)
          ? Effect.succeed({
              key,
              contentType: 'application/gzip',
              size: 1,
              lastModified: '2026-10-17T08:00:00.000Z',
            })
          : Effect.fail(new StorageError({ cause: storageObjectNotFound(key) })),
      objectIdentity: () => Effect.succeed({ kind: 'none' as const }),
      hashObject: () => Effect.die('unexpected hashObject'),
      statObject: (key) =>
        objects.has(key)
          ? Effect.succeed({ size: 1 })
          : Effect.fail(new StorageError({ cause: storageObjectNotFound(key) })),
      findOtherSpelling: () => Effect.succeedNone,
      list: () => Effect.die('unexpected list'),
      listPage: () => Effect.die('unexpected listPage'),
      catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
      catalogFacts: () => Effect.die('unexpected catalogFacts'),
      getTotalBytes: Effect.die('unexpected getTotalBytes'),
    })
  )
  return { layer, writes }
}

/** A host whose backup unit runs `during` before it hands back the archive. */
const backingUp = (during: () => void) =>
  Layer.succeed(
    InstanceSupervisor,
    InstanceSupervisor.of({
      ...untouchedService,
      backup: () =>
        Effect.sync(() => {
          during()
          return new TextEncoder().encode('archive')
        }),
    })
  )

const backUp = (
  storage: Layer.Layer<StorageService>,
  host: Layer.Layer<InstanceSupervisor>,
  objectKey: string = OBJECT_KEY
): Promise<ActionOutcome> => {
  const declared = handleInstanceBackup(
    {
      name: 'nightly',
      type: 'instance',
      operator: 'backup',
      props: { slug: 'crm', destination: { objectKey } },
    },
    app,
    // Started by hand with nobody signed in behind it: judged, and no role is read.
    { ...automation, startedByHand: true }
  )
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing, as in applyStored
  const program = declared as Effect.Effect<
    ActionOutcome,
    never,
    StorageService | InstanceSupervisor
  >
  return Effect.runPromise(
    program.pipe(Effect.provide(Layer.merge(storage, host)), withHostActions)
  )
}

describe('instance/backup in a hand-started run — a file stored during the unit is kept', () => {
  test('a file stored at the key while the unit runs fails the step, and is kept', async () => {
    const objects = new Map<string, string>()
    const { layer, writes } = recordingStore(objects)

    const outcome = await backUp(
      layer,
      backingUp(() => objects.set(OBJECT_KEY, 'someone else'))
    )

    expect(outcome).toEqual({ status: 'failure', error: 'Resource not found', retryable: false })
    expect(objects.get(OBJECT_KEY)).toBe('someone else')
    expect(writes).toEqual([])
  })

  test('a key still free when the unit ends is written create-only', async () => {
    const objects = new Map<string, string>()
    const { layer, writes } = recordingStore(objects)

    const outcome = await backUp(
      layer,
      backingUp(() => undefined)
    )

    expect(outcome).toMatchObject({ status: 'success', output: { objectKey: OBJECT_KEY } })
    expect(writes).toEqual([{ key: OBJECT_KEY, mode: 'create-only' }])
    expect(objects.get(OBJECT_KEY)).toBe('archive')
  })

  test('a key in a folder only the engine writes in fails the step before the unit runs', async () => {
    const { layer, writes } = recordingStore(new Map<string, string>())
    const ran: string[] = []

    const outcome = await backUp(
      layer,
      backingUp(() => ran.push('backup')),
      'signature-evidence/requests/r-1/signed.pdf'
    )

    expect(outcome).toMatchObject({
      status: 'failure',
      error: 'instance: destination.objectKey is in a folder only the engine writes in',
    })
    expect(ran).toEqual([])
    expect(writes).toEqual([])
  })
})
