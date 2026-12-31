/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, inArray, ne } from 'drizzle-orm'
import {
  FolderFileRecordDatabaseError,
  FolderFileRecordRepository,
  type FolderWatchKey,
} from '@/application/ports/repositories/automations/folder-file-record-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { automationFolderFiles as automationFolderFilesPg } from '@/infrastructure/database/drizzle/schema/automation-folder-files'
import { automationFolderFiles as automationFolderFilesSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-folder-files'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

// The PG table qualifies `system.automation_folder_files`, the SQLite mirror
// the flat `system_automation_folder_files`; resolved once at module-init.
const folderFiles = resolveDialectSchema(automationFolderFilesPg, automationFolderFilesSqlite)

const wrap = makeDbWrap((cause) => new FolderFileRecordDatabaseError({ cause }))

/** The row marking a folder as looked at by an automation: no file has an empty name. */
const LOOKED_AT = ''

/** The rows of one automation's watch of one folder. */
const ofWatch = (key: FolderWatchKey) =>
  and(eq(folderFiles.automationName, key.automationName), eq(folderFiles.folder, key.folder))

/** How many paths one `forget` statement names. */
const FORGET_BATCH = 500

/** One watch as a single text, to compare pairs. */
const watchId = (key: FolderWatchKey): string => JSON.stringify([key.automationName, key.folder])

/** Delete every row of `key`, a few hundred per statement, so no statement holds the table long. */
const forgetWatch = async (db: PortableDb, key: FolderWatchKey): Promise<void> => {
  const batch = await db
    .select({ path: folderFiles.path })
    .from(folderFiles)
    .where(ofWatch(key))
    .limit(FORGET_BATCH)
  if (batch.length === 0) return
  const paths = batch.map((row) => row.path)
  await db.delete(folderFiles).where(and(ofWatch(key), inArray(folderFiles.path, paths)))
  if (batch.length === FORGET_BATCH) await forgetWatch(db, key)
}

const members: MembersOverDatabase<typeof FolderFileRecordRepository> = {
  read: (db) => (key) =>
    wrap(async () => {
      const rows = await db
        .select({ path: folderFiles.path, version: folderFiles.version })
        .from(folderFiles)
        .where(ofWatch(key))
      if (!rows.some((row) => row.path === LOOKED_AT)) return undefined
      return new Map(
        rows.filter((row) => row.path !== LOOKED_AT).map((row) => [row.path, row.version] as const)
      ) as ReadonlyMap<string, string>
    }),

  baseline: (db) => (key, entries) =>
    withPromiseTransaction(
      db,
      async (tx) => {
        await tx.delete(folderFiles).where(ofWatch(key))
        const rows = [{ path: LOOKED_AT, version: LOOKED_AT }, ...entries].map((entry) => ({
          automationName: key.automationName,
          folder: key.folder,
          path: entry.path,
          version: entry.version,
        }))
        // One statement per few hundred rows, so a full folder stays under every bind limit.
        const batches = Array.from({ length: Math.ceil(rows.length / FORGET_BATCH) }, (_, n) =>
          rows.slice(n * FORGET_BATCH, (n + 1) * FORGET_BATCH)
        )
        await batches.reduce(
          (previous, batch) => previous.then(() => tx.insert(folderFiles).values(batch)),
          Promise.resolve() as Promise<unknown>
        )
      },
      (cause) => new FolderFileRecordDatabaseError({ cause })
    ),

  // One statement: the row changes only when it held another version (or none),
  // and only a changed row comes back, so of two servers one claims it.
  claim: (db) => (key, entry) =>
    wrap(async () => {
      const claimed = await db
        .insert(folderFiles)
        .values({
          automationName: key.automationName,
          folder: key.folder,
          path: entry.path,
          version: entry.version,
        })
        .onConflictDoUpdate({
          target: [folderFiles.automationName, folderFiles.folder, folderFiles.path],
          set: { version: entry.version, recordedAt: new Date() },
          setWhere: ne(folderFiles.version, entry.version),
        })
        .returning({ path: folderFiles.path })
      return claimed.length > 0
    }),

  forget: (db) => (key, paths) =>
    wrap(async () => {
      const named = paths.filter((path) => path !== LOOKED_AT)
      const batches = Array.from({ length: Math.ceil(named.length / FORGET_BATCH) }, (_, n) =>
        named.slice(n * FORGET_BATCH, (n + 1) * FORGET_BATCH)
      )
      await batches.reduce(
        (previous, batch) =>
          previous.then(() =>
            db.delete(folderFiles).where(and(ofWatch(key), inArray(folderFiles.path, batch)))
          ),
        Promise.resolve() as Promise<unknown>
      )
    }),

  forgetUndeclared: (db) => (declared) =>
    wrap(async () => {
      const kept = new Set(declared.map(watchId))
      const watches = await db
        .selectDistinct({ automationName: folderFiles.automationName, folder: folderFiles.folder })
        .from(folderFiles)
      const gone = watches.filter((key) => !kept.has(watchId(key)))
      await gone.reduce(
        (previous, key) => previous.then(() => forgetWatch(db, key)),
        Promise.resolve() as Promise<unknown>
      )
      return gone.length
    }),
}

/** The record of the files each `folder` trigger handled, over the app's database. */
export const FolderFileRecordRepositoryLive = layerOverDatabase(FolderFileRecordRepository, members)
