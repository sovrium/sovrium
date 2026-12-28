/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The identity a local store is prepared with at boot: the mark its folder
 * keeps (`store-mark.ts`), read, or written when the folder has none.
 *
 * A folder with no mark is compared with the catalog: recent keys of each
 * local store it records are looked for in the folder. None there: a new
 * store, with a new mark. Files of exactly one store there: that store, whose
 * mark was lost in a copy, and its mark is written back. Files of more than
 * one: the server refuses to start, naming each store and how many of its
 * files are there, since no mark can be chosen without pointing deletes at
 * the wrong files.
 *
 * Owed deletes and replace holds recorded under the folder's resolved path
 * (as a store was named before it had a mark) are then carried to the mark,
 * in one transaction, before the store serves anything. File rows are not:
 * none was written under a path by a released version.
 *
 * A database that cannot be reached fails the preparation as
 * {@link StoreCatalogUnreachable}, before any mark is read into a decision or
 * written: the caller prepares the store again once the database answers.
 */

import { desc, eq, like, sql } from 'drizzle-orm'
import { Data, Effect } from 'effect'
import { StorageError } from '@/application/ports/services/storage-service'
import { collectCauseChain, driverErrorCodeOf } from '@/domain/errors/driver-failure'
import { isDatabaseUnreachable } from '@/domain/errors/unreachable-database-error'
import { isStoreMark, type StoreIdentity } from '@/domain/kernel/identity/store-identity'
import {
  fileStorageMetadataTable,
  owedObjectDeletesTable,
  replaceHoldsTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { logWarning } from '@/infrastructure/logging/logger'
import { attemptStorage, toStorageError } from './storage-attempt'
import { localStoreIdentity } from './store-identity'
import {
  MARK_SAMPLE_SIZE,
  decideFolderStore,
  readLocalMark,
  storeMarkPath,
  writeLocalMark,
  type LocalMark,
} from './store-mark'
import { rekeyStoreRecords } from './store-rekey'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const SQLITE_MISSING_SCHEMA = /^no such (table|column): /
/** PostgreSQL `undefined_table` and `undefined_column`. */
const POSTGRES_MISSING_SCHEMA = new Set(['42P01', '42703'])

/**
 * Whether a failed query met a table or a column its database has not been
 * migrated to yet: the storage is prepared as its layer is built, which may
 * be before the server migrates the schema. SQLite reports both with no
 * result code, so its message tells them; PostgreSQL by SQLSTATE.
 */
const isMissingSchema = (error: unknown): boolean =>
  POSTGRES_MISSING_SCHEMA.has(driverErrorCodeOf(error) ?? '') ||
  collectCauseChain(error).some(
    (node) => typeof node.message === 'string' && SQLITE_MISSING_SCHEMA.test(node.message)
  )

/**
 * The catalog a store is prepared against could not be reached: no mark was
 * decided or written, and nothing was carried. The preparation is to be run
 * again once the database answers (`local-store-deferral.ts`).
 */
export class StoreCatalogUnreachable extends Data.TaggedError('StoreCatalogUnreachable')<{
  readonly cause: unknown
}> {}

/** A failed catalog read or write: unreachable, or any other storage failure. */
const toCatalogError = (cause: unknown): StorageError | StoreCatalogUnreachable =>
  isDatabaseUnreachable(cause) ? new StoreCatalogUnreachable({ cause }) : toStorageError(cause)

/** One call into the catalog, failing as {@link toCatalogError} decides. */
const attemptCatalog = <A>(
  run: () => Promise<A>
): Effect.Effect<A, StorageError | StoreCatalogUnreachable> =>
  Effect.tryPromise({ try: run, catch: toCatalogError })

/**
 * `run`, or `absent` when the catalog it reads is not migrated yet: a database
 * with no such table or column records nothing of it. Any other failure stays.
 */
const unlessUnmigrated = async <A>(run: () => Promise<A>, absent: A): Promise<A> => {
  try {
    return await run()
  } catch (error) {
    if (isMissingSchema(error)) return absent
    throw error
  }
}

/**
 * The newest keys of each local store the catalog records; none when the
 * catalog is not migrated yet. What a folder with no mark is compared with, at
 * boot and by `sovrium storage moved`.
 */
export const recentKeysByMark = (
  client: PortableDb
): Promise<ReadonlyMap<string, readonly string[]>> =>
  unlessUnmigrated(() => sampledKeysByMark(client), new Map<string, readonly string[]>())

const sampledKeysByMark = async (
  client: PortableDb
): Promise<ReadonlyMap<string, readonly string[]>> => {
  const files = fileStorageMetadataTable()
  const stores = await client
    .selectDistinct({ store: files.store })
    .from(files)
    .where(like(files.store, 'local:%'))
  const marks = stores
    .map((row) => row.store ?? '')
    .filter((store) => isStoreMark(store))
    .toSorted()
  const sampled = await Promise.all(
    marks.map(async (store) => {
      const rows = await client
        .select({ key: files.key })
        .from(files)
        .where(eq(files.store, store))
        .orderBy(desc(files.createdAt))
        .limit(MARK_SAMPLE_SIZE)
      return [store, rows.map((row) => row.key)] as const
    })
  )
  return new Map(sampled)
}

const notAccessible = (dir: string, problem: string): StorageError =>
  new StorageError({
    message: `Local storage directory "${dir}" is not accessible: ${problem}`,
    cause: problem,
  })

/** The identity a mark the folder holds names, or the refusal of a mark that cannot be trusted. */
const identityOf = (dir: string, mark: LocalMark): Effect.Effect<StoreIdentity, StorageError> =>
  mark.kind === 'mark'
    ? Effect.succeed(mark.identity)
    : Effect.fail(
        notAccessible(
          dir,
          mark.kind === 'invalid'
            ? `its store mark ${storeMarkPath(dir)} cannot be used: ${mark.problem}`
            : `its store mark ${storeMarkPath(dir)} could not be written`
        )
      )

/** The mark written into a folder that had none, as the catalog decides it. */
const markFolder = (
  dir: string,
  client: PortableDb
): Effect.Effect<StoreIdentity, StorageError | StoreCatalogUnreachable> =>
  Effect.gen(function* () {
    const keysByMark = yield* attemptCatalog(() => recentKeysByMark(client))
    const decision = decideFolderStore(dir, keysByMark)
    if (decision.kind === 'conflict') {
      const stores = decision.stores
        .map((store) => `${store.store} (${String(store.present)} file(s))`)
        .join(', ')
      return yield* notAccessible(
        dir,
        `it has no store mark and holds files of more than one store: ${stores}. Keep one store's files in it`
      )
    }
    const wanted =
      decision.kind === 'adopt'
        ? decision.identity
        : `local:${yield* Effect.sync(() => crypto.randomUUID())}`
    const written = yield* attemptStorage(() => writeLocalMark(dir, wanted))
    if (decision.kind === 'adopt' && written.kind === 'mark') {
      yield* Effect.sync(() =>
        logWarning(
          `[storage] "${dir}" had no store mark; its files are those of the store ${written.identity}, whose mark was written back`
        )
      )
    }
    return yield* identityOf(dir, written)
  })

/**
 * Carry the owed deletes and replace holds recorded under the folder's path
 * (`from`) to its mark (`to`), in one transaction. A table the database has
 * not been migrated to yet holds nothing to carry; the next preparation, after
 * the migration, carries what it holds.
 */
const adoptPathRecords = (
  client: PortableDb,
  from: string,
  to: string
): Effect.Effect<void, StorageError | StoreCatalogUnreachable> =>
  Effect.gen(function* () {
    const owed = owedObjectDeletesTable()
    const holds = replaceHoldsTable()
    const parts = yield* attemptCatalog(async () => ({
      owed: await unlessUnmigrated(
        () =>
          client
            // Whose file it was is carried too: a ledger without that column yet waits for the
            // migration. Named with its table, since SQLite reads a bare quoted name it does
            // not know as text instead of failing.
            .select({ owner: sql`${owed}.${sql.identifier(owed.organizationId.name)}` })
            .from(owed)
            .limit(1)
            .then(() => true),
        false
      ),
      holds: await unlessUnmigrated(
        () =>
          client
            .select({ store: holds.store })
            .from(holds)
            .limit(1)
            .then(() => true),
        false
      ),
    }))
    if (!parts.owed && !parts.holds) return
    yield* withPromiseTransaction(
      client,
      (tx) => rekeyStoreRecords(tx, { from, to, files: false, ...parts }),
      toCatalogError
    )
  })

/**
 * The identity of the local store kept in `dir`: its mark, read, or written
 * as the catalog decides (see the module comment); and the debts and holds
 * recorded under its path, carried to it. A mark that cannot be trusted, and a
 * folder holding several stores' files, fail as an inaccessible directory; a
 * database that cannot be reached, as {@link StoreCatalogUnreachable}.
 */
export const prepareLocalStoreIdentity = (
  dir: string,
  client: PortableDb
): Effect.Effect<StoreIdentity, StorageError | StoreCatalogUnreachable> =>
  Effect.gen(function* () {
    const mark = yield* Effect.sync(() => readLocalMark(dir))
    const identity =
      mark.kind === 'absent' ? yield* markFolder(dir, client) : yield* identityOf(dir, mark)
    const path = localStoreIdentity(dir)
    if (path !== identity) yield* adoptPathRecords(client, path, identity)
    return identity
  }).pipe(Effect.withSpan('storage.prepare-local-store-identity'))
