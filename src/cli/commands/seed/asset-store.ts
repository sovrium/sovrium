/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the `@asset:` files of one seed run are stored, and whose they are: a
 * file goes with its row. In an app serving customer organisations, one on a
 * record of the organisation the run seeds is that organisation's; one on a
 * record of a shared table is nobody's, as the record is.
 */

import { Effect } from 'effect'
import { StorageService } from '@/application/ports/services'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { inferMimeFromKey } from '@/domain/kernel/identity/mime-types'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { assetFileName } from '@/domain/models/seed'
import { buildSeededStorageKey } from '@/infrastructure/storage/upload-key'
import { SeedStorageLive } from './database'
import { organizationHeldIn } from './organization'
import { SeedResolutionError } from './resolution-error'
import type { App } from '@/domain/models/app'

/** Memoises the storage service's build; each run memoises its own. */
const cachedStorage = Effect.cached(Effect.provide(Effect.service(StorageService), SeedStorageLive))

/** Stores the `@asset:` files of one run: the run's one storage service, built on first use. */
export interface SeedAssetStore {
  readonly storage: Effect.Success<typeof cachedStorage>
  /** The reach a file of a row of `table` is stored in. */
  readonly reachIn: (table: string) => OrganizationReach
}

/**
 * One storage service for a whole run, built on the first file it stores and
 * reused for every file after it — not one build per file. Nothing is built for
 * a run that stores no file: the build is cached, and runs on first use. A
 * build that fails fails every upload the same way, as each per-file build
 * did. The service holds no resource to release.
 */
export const seedAssetStore = (run?: {
  readonly app: Readonly<App>
  readonly reach: OrganizationReach
}): SeedAssetStore => ({
  storage: Effect.runSync(cachedStorage),
  reachIn: (table) => {
    if (run === undefined) return NEUTRAL_REACH
    return organizationHeldIn(run.reach, table) === undefined ? reachOfNobody(run.app) : run.reach
  },
})

/** Where one seeded file goes: its bucket, its layer folder, and the slot it fills. */
export interface AssetTarget {
  readonly bucket: string
  readonly dir: string
  readonly table: string
  readonly key: string
  readonly field: string
  /** Whether the file is stored, or only its key worked out. */
  readonly store: boolean
}

/**
 * Upload one `seed/assets/<path>` into the bucket its field declares — the
 * built-in `system` bucket for a field that names none — and return the bare
 * storage key. The read path resolves the key through the same bucket, so a
 * file stored anywhere else would never be found.
 *
 * The key ends with the file's own name, never its folder, and its prefix is
 * derived from the slot, the organisation the row is of and the bytes
 * (`buildSeededStorageKey`), so a replay of the same file into the same slot
 * stores the same key.
 */
export const uploadAsset = async (
  store: SeedAssetStore,
  target: AssetTarget,
  path: string,
  position: number
): Promise<string> => {
  const source = Bun.file(`${target.dir}/assets/${path}`)
  if (!(await source.exists())) {
    throw new SeedResolutionError(`asset "${path}" not found in ${target.dir}/assets`)
  }
  const filename = assetFileName(path)
  const bytes = new Uint8Array(await source.arrayBuffer())
  const reach = store.reachIn(target.table)
  const organizationId = reach.kind === 'one' ? reach.organizationId : undefined
  const key = buildSeededStorageKey({ ...target, organizationId, position, filename, bytes })
  if (!target.store) return key
  // Promise-shaped: the record writer awaits each upload.
  return Effect.runPromise(
    Effect.flatMap(store.storage, (service) =>
      service.upload(key, bytes, inferMimeFromKey(filename), target.bucket)
    ).pipe(withinReach(reach))
  ).then(() => key)
}
