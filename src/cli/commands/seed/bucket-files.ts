/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import --apply` — storing the imported bucket files in the
 * instance's own bucket store, under the same path in the same bucket, through
 * the storage service the server reads from, so the app serves each one at
 * `/api/buckets/<bucket>/files/<path>`. Part of the seed family: it writes
 * through storage as `@asset:` references do. In an app serving customer
 * organisations the files belong to the one the import names.
 */

import { Data, Effect } from 'effect'
import { StorageService } from '@/application/ports/services'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { isStorageObjectNotFound } from '@/application/ports/services/storage-service'
import { applyDatabaseMigrations, refuse, requireApp } from '@/cli/commands/app-prelude'
import { seededBucketPath } from '@/cli/commands/import/write-buckets'
import { inferMimeFromKey } from '@/domain/kernel/identity/mime-types'
import {
  reachOfNobody,
  reachOfOrganization,
} from '@/domain/models/app/auth/organization-reach-service'
import { SeedStorageLive } from './database'
import { requireSeedOrganization } from './require-organization'
import type { BucketFileCopy } from '@/domain/models/import/accounts-buckets-mapper-service'

/** A seeded bucket file that could not be read back from `seed/import/buckets/`. */
class BucketFileReadError extends Data.TaggedError('BucketFileReadError')<{
  readonly message: string
  readonly cause: unknown
}> {}

/** A path of the bucket another customer organisation's file is stored at already. */
class BucketPathTakenError extends Data.TaggedError('BucketPathTakenError')<{
  readonly message: string
}> {}

const taken = ({ bucket, path }: BucketFileCopy) =>
  new BucketPathTakenError({
    message: `${bucket}/${path} already holds a file of another organisation`,
  })

/** The files a run stores, and whose they are. */
interface BucketFilesRun {
  readonly files: readonly BucketFileCopy[]
  readonly migrated: boolean
  /** `--organization <id>` — the customer organisation the files belong to. */
  readonly organization?: string | undefined
}

/**
 * Store each seeded bucket file in the instance's bucket store, under its path
 * in its bucket. The app's migrations are applied first unless the seed run
 * just applied them.
 */
export const storeBucketFiles = async (
  configPath: string,
  projectRoot: string,
  input: BucketFilesRun
): Promise<void> => {
  if (input.files.length === 0) return
  const { app, authoredTableIds } = await requireApp(configPath)
  if (!input.migrated) {
    await applyDatabaseMigrations(app, { authoredTableIds })
    await requireSeedOrganization(app, { tables: [], mode: 'upsert' }, input.organization)
  }
  const reach =
    input.organization === undefined
      ? reachOfNobody(app)
      : reachOfOrganization(app, { id: input.organization })
  const program = Effect.gen(function* () {
    const storage = yield* StorageService
    yield* Effect.forEach(
      input.files,
      (file) =>
        Effect.gen(function* () {
          const bytes = new Uint8Array(
            yield* Effect.tryPromise({
              try: () => Bun.file(seededBucketPath(projectRoot, file)).arrayBuffer(),
              catch: (cause) =>
                new BucketFileReadError({
                  message: `bucket file ${file.bucket}/${file.path} could not be read`,
                  cause,
                }),
            })
          )
          yield* storage
            .upload(file.path, bytes, inferMimeFromKey(file.path), file.bucket)
            .pipe(
              Effect.mapError((error) => (isStorageObjectNotFound(error) ? taken(file) : error))
            )
        }),
      { discard: true }
    )
  })
  // A step of the seed command's async run; the run stays where it is awaited.
  await Effect.runPromise(program.pipe(withinReach(reach), Effect.provide(SeedStorageLive))).catch(
    (error: unknown) =>
      refuse(
        `Error: storing the bucket files failed: ${error instanceof Error ? error.message : String(error)}`
      )
  )
}
