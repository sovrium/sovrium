/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  StoreTransfer,
  StoreTransferError,
  type TransferFile,
  type TransferTarget,
} from '@/application/ports/services/store-transfer'
import { parseStorageEnvConfig } from '@/domain/models/process-env/storage/storage'
import { appendAuditEntryOrFail } from '@/infrastructure/audit-log/drizzle-store'
import { Database, DatabaseLive } from '@/infrastructure/database/drizzle/layer'
import { getPgDb } from '@/infrastructure/database/drizzle/portable-db'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { isProcessRunning, readLockFile } from '@/infrastructure/server/lock-file'
import { localHashObject, resolveStoragePath } from '@/infrastructure/storage/local-adapter'
import { createS3Client, s3Upload } from '@/infrastructure/storage/s3-adapter'
import { s3HashObject } from '@/infrastructure/storage/s3-bounded-download'
import { findMissingS3EnvVar } from '@/infrastructure/storage/s3-reachability'
import { configuredStore } from '@/infrastructure/storage/store-identity'
import type { StoredObjectHash } from '@/application/ports/services/storage-service'
import type { StorageEnvConfig } from '@/domain/models/process-env/storage/storage'
import type { PgDb } from '@/infrastructure/database/drizzle/db'

/**
 * The transfer of the install this host would boot (`sovrium storage
 * transfer`): the database `DATABASE_URL` names, opened for the command and
 * closed with it, and the store the `STORAGE_*` variables name, read as the
 * server reads them at boot. Its bytes are written to that store directly,
 * never through a server, and each is read back before its record moves.
 */

const attempt = <A>(action: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new StoreTransferError({ action, cause }) })

/** The store the server uses, or which variable keeps it from being read. */
const targetStore = (): TransferTarget => {
  const store = configuredStore()
  if (store !== undefined) return { kind: 'store', store: store.identity, provider: store.provider }
  return { kind: 'unreadable', variable: findMissingS3EnvVar() }
}

/** One file kept in the database: the key it is stored under, its recorded type, its bytes. */
interface DatabaseCopy {
  readonly key: string
  readonly mimeType: string
  readonly bytes: Uint8Array
}

/** The bytes of one file kept in the database, with the key and type it is recorded under. */
const databaseCopy = async (client: PgDb, id: string): Promise<DatabaseCopy> => {
  const rows = (await client.execute(sql`
    SELECT m.key AS key, m.mime_type AS mime_type, b.content AS content
    FROM system.file_storage_metadata m
    JOIN system.file_storage_bytea b ON b.metadata_id = m.id
    WHERE m.id = ${id} AND m.storage_provider = 'bytea'
  `)) as readonly {
    readonly key: string
    readonly mime_type: string
    readonly content: Uint8Array
  }[]
  const row = rows[0]
  if (row === undefined) throw new Error('the file is no longer kept in the database')
  return { key: row.key, mimeType: row.mime_type, bytes: new Uint8Array(row.content) }
}

/**
 * Write the copy at its key in the configured store, replacing any object
 * there, and hash it back. An S3 object carries the type its record names, as
 * one the server uploads does.
 */
const writeAndHash = async (
  config: StorageEnvConfig,
  copy: DatabaseCopy
): Promise<StoredObjectHash> => {
  const { key, bytes, mimeType } = copy
  if (config.provider === 's3') {
    const client = createS3Client(config)
    await Effect.runPromise(
      s3Upload({ client, bucket: config.bucket, key, content: bytes, mimeType })
    )
    return Effect.runPromise(s3HashObject(client, config.bucket, key))
  }
  if (config.provider === 'local') {
    const path = resolveStoragePath(config.directory, key)
    await mkdir(dirname(path), { recursive: true })
    await Bun.write(path, bytes)
    return localHashObject(config.directory, key)
  }
  throw new Error('the server keeps its files in the database')
}

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** The files kept in the database, oldest first. Only PostgreSQL keeps files there. */
const keptFiles = (client: PgDb) =>
  attempt('read the files kept in the database', async () => {
    const rows = (await client.execute(sql`
      SELECT m.id AS id, m.size AS size
      FROM system.file_storage_metadata m
      JOIN system.file_storage_bytea b ON b.metadata_id = m.id
      WHERE m.storage_provider = 'bytea'
      ORDER BY m.created_at, m.id
    `)) as readonly { readonly id: string; readonly size: number | string }[]
    return rows.map((row): TransferFile => ({ id: row.id, size: Number(row.size) }))
  })

export const StoreTransferLive = Layer.effect(
  StoreTransfer,
  Effect.gen(function* () {
    const database = yield* Database
    const { client, dialect } = database
    return StoreTransfer.of({
      serverRunning: attempt('read the server lock', async () => {
        const lock = await readLockFile()
        return lock !== undefined && isProcessRunning(lock.pid)
      }),
      target: Effect.sync(targetStore),
      databaseFiles:
        dialect.kind === 'postgres' ? keptFiles(getPgDb(database)) : Effect.succeed([]),
      copy: (file) =>
        attempt('copy a file to the server store', async () => {
          const copy = await databaseCopy(getPgDb(database), file.id)
          const read = await writeAndHash(parseStorageEnvConfig(process.env), copy)
          const same = read.size === copy.bytes.length && read.sha256 === sha256Of(copy.bytes)
          return same ? 'verified' : 'mismatch'
        }),
      settle: (file, target) =>
        withPromiseTransaction(
          client,
          async (tx) => {
            const pg = getPgDb({ dialect, tx })
            await pg.execute(sql`
              UPDATE system.file_storage_metadata
              SET storage_provider = ${target.provider}, store = ${target.store}
              WHERE id = ${file.id} AND storage_provider = 'bytea'
            `)
            await pg.execute(
              sql`DELETE FROM system.file_storage_bytea WHERE metadata_id = ${file.id}`
            )
          },
          (cause) => new StoreTransferError({ action: 'move the record of a file', cause })
        ),
      record: (entry) =>
        withPromiseTransaction(
          client,
          (tx) => appendAuditEntryOrFail({ tx, dialect }, entry),
          (cause) => new StoreTransferError({ action: 'record the transfer', cause })
        ),
    })
  })
).pipe(Layer.provide(DatabaseLive))
