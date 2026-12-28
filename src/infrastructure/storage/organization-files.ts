/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { Effect, Option } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import {
  storageObjectNotFound,
  uploadTargetParts,
} from '@/application/ports/services/storage-service'
import {
  answersFileOf,
  changesFileOf,
  readsFilesOfNobody,
} from '@/domain/models/app/auth/organization-file-service'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { filedWrite } from './filed-write'
import { attemptStorage, toStorageError } from './storage-attempt'
import type {
  StorageService,
  StorageError,
  StorageMembers,
} from '@/application/ports/services/storage-service'
import type { FiledStorage, StoredFileOwner } from '@/application/ports/services/stored-file-owner'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * The stored files of an app serving several customer organisations.
 *
 * Keys are flat, and every organisation's files share one store. The catalog row
 * of a file carries the organisation of who stored it, or none (a visitor's, a
 * person's picture, one kept with a record every organisation shares). Before a
 * provider reads or changes a file named by its key, its row is asked whose it
 * is: another organisation's answers exactly as a key nothing is stored at. One
 * of nobody is answered, and said to be nobody's: whether it is handed to a
 * person is for the caller to ask.
 *
 * An app serving no organisations asks nothing: its calls reach the provider as
 * they are.
 */

type Limited = Exclude<OrganizationReach, { readonly kind: 'neutral' }>

type Allows = (reach: Limited, organization: string | null) => boolean

/** The organisation of each of `keys` the catalog has a row for. */
const organizationsOf = ({ client }: DatabaseService, keys: readonly string[]) =>
  attemptStorage(async () => {
    const files = fileStorageMetadataTable()
    const rows = await client
      .select({ key: files.key, organization: files.organizationId })
      .from(files)
      .where(inArray(files.key, [...keys]))
    return new Map(rows.map((row) => [row.key, row.organization] as const))
  })

/**
 * Whose the file a call at `key` lands on is: the row of the key, or of another
 * spelling the store would serve it as. `null` where no row names one.
 */
const organizationAt = Effect.fnUntraced(function* (
  database: DatabaseService,
  storage: StorageMembers,
  key: string
) {
  const own = (yield* organizationsOf(database, [key])).get(key)
  if (own !== undefined) return own
  const other = Option.getOrUndefined(yield* storage.findOtherSpelling(key))
  if (other === undefined) return null
  return (yield* organizationsOf(database, [other.key])).get(other.key) ?? null
})

/** Only the keys whose file the caller reads. */
const keysReached = Effect.fnUntraced(function* (
  database: DatabaseService,
  reach: OrganizationReach,
  keys: readonly string[]
) {
  if (reach.kind === 'neutral' || keys.length === 0) return keys
  const owners = yield* organizationsOf(database, keys)
  return keys.filter((key) => answersFileOf(reach, owners.get(key) ?? null))
})

/** Only the entries whose file the caller reads. */
const entriesReached = <V>(
  database: DatabaseService,
  reach: OrganizationReach,
  found: ReadonlyMap<string, V>
): Effect.Effect<ReadonlyMap<string, V>, StorageError> =>
  Effect.map(keysReached(database, reach, [...found.keys()]), (keys) =>
    keys.length === found.size ? found : new Map(keys.map((key) => [key, found.get(key) as V]))
  )

/** `facts`, said to be nobody's where `organization` is none and the caller reads such a file by leave. */
const withOwner = <F extends StoredFileOwner>(
  reach: Limited,
  organization: string | null,
  facts: F
): F => (organization === null && !readsFilesOfNobody(reach) ? { ...facts, ofNobody: true } : facts)

/** The facts of the files the caller reads, each said to be nobody's where it is. */
const factsReached = Effect.fnUntraced(function* <F extends StoredFileOwner>(
  database: DatabaseService,
  reach: OrganizationReach,
  found: ReadonlyMap<string, F>
) {
  if (reach.kind === 'neutral' || found.size === 0) return found
  const owners = yield* organizationsOf(database, [...found.keys()])
  const ownerOf = (key: string) => owners.get(key) ?? null
  return new Map(
    [...found]
      .filter(([key]) => answersFileOf(reach, ownerOf(key)))
      .map(([key, facts]) => [key, withOwner(reach, ownerOf(key), facts)] as const)
  )
})

/** What a call found, `keep` applied to it for the reach of its caller. */
const keeping = <A>(
  call: Effect.Effect<A, StorageError>,
  keep: (reach: OrganizationReach, found: A) => Effect.Effect<A, StorageError>
) =>
  Effect.flatMap(OrganizationBoundary, (reach) =>
    Effect.flatMap(call, (found) => keep(reach, found))
  )

/** The members naming several files at once: each answers for the files the caller reads. */
const listingsWithin = (database: DatabaseService, storage: StorageMembers) =>
  ({
    list: (prefix) =>
      keeping(storage.list(prefix), (reach, keys) => keysReached(database, reach, keys)),
    // A page may hold fewer keys than asked: what is left out is another organisation's.
    listPage: (input) =>
      keeping(storage.listPage(input), (reach, page) =>
        Effect.map(keysReached(database, reach, page.keys), (keys) => ({ ...page, keys }))
      ),
    catalogBuckets: (keys) =>
      keeping(storage.catalogBuckets(keys), (reach, found) =>
        entriesReached(database, reach, found)
      ),
    catalogFacts: (keys, bucket) =>
      keeping(storage.catalogFacts(keys, bucket), (reach, found) =>
        factsReached(database, reach, found)
      ),
  }) satisfies Partial<StorageService['Service']>

/** {@link FiledStorage}: only a row filed under nobody, or under `from`, is changed. */
const filing = ({ client }: DatabaseService): FiledStorage => ({
  fileUnderOrganization: (keys, from) =>
    Effect.flatMap(OrganizationBoundary, (reach) => {
      const gives = reach.kind === 'one' || (reach.kind === 'none' && from !== undefined)
      if (!gives || keys.length === 0) return Effect.void
      const organizationId = reach.kind === 'one' ? reach.organizationId : null
      return filedWrite(client, organizationId, async (db) => {
        const files = fileStorageMetadataTable()
        const ofNobody = isNull(files.organizationId)
        const movable = from === undefined ? ofNobody : or(ofNobody, eq(files.organizationId, from))
        await db
          .update(files)
          .set({ organizationId })
          .where(and(inArray(files.key, [...keys]), movable))
      })
    }),
})

/** What a call found, told to a caller of `reach` for a file of `organization`. */
type Told<A> = (reach: Limited, organization: string | null, found: A) => A

/** One call at one key, made where `allows` admits its caller to the file there. */
const callsWithin =
  (database: DatabaseService, storage: StorageMembers) =>
  (allows: Allows) =>
  <A>(key: string, call: Effect.Effect<A, StorageError>, told?: Told<A>) =>
    Effect.flatMap(OrganizationBoundary, (reach) => {
      if (reach.kind === 'neutral') return call
      return Effect.flatMap(organizationAt(database, storage, key), (organization) => {
        if (!allows(reach, organization)) {
          return Effect.fail(toStorageError(storageObjectNotFound(key)))
        }
        return told === undefined
          ? call
          : Effect.map(call, (found) => told(reach, organization, found))
      })
    })

/** `storage`, each file answered within the organisation of the caller. */
export const filesWithinOrganization = (
  database: DatabaseService,
  storage: StorageMembers
): StorageService['Service'] => {
  const reading = callsWithin(database, storage)(answersFileOf)
  const changing = callsWithin(database, storage)(changesFileOf)
  return {
    ...storage,
    upload: (key, content, mimeType, target) =>
      Effect.flatMap(OrganizationBoundary, (reach) =>
        changing(
          key,
          storage.upload(
            key,
            content,
            mimeType,
            reach.kind === 'one'
              ? { ...uploadTargetParts(target), organizationId: reach.organizationId }
              : target
          )
        )
      ),
    downloadBounded: (key, bucket, maxBytes) =>
      reading(key, storage.downloadBounded(key, bucket, maxBytes)),
    delete: (key, bucket) => changing(key, storage.delete(key, bucket)),
    getMetadata: (key, bucket) => reading(key, storage.getMetadata(key, bucket), withOwner),
    statObject: (key) => reading(key, storage.statObject(key)),
    objectIdentity: (key) => reading(key, storage.objectIdentity(key)),
    hashObject: (key) => reading(key, storage.hashObject(key)),
    ...listingsWithin(database, storage),
    ...filing(database),
  }
}
