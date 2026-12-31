/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import {
  OwedDeletesLedger,
  OwedDeletesLedgerError,
} from '@/application/ports/services/owed-deletes-ledger'
import { isStoreMark } from '@/domain/kernel/identity/store-identity'
import { appendAuditEntryOrFail } from '@/infrastructure/audit-log/drizzle-store'
import { Database, DatabaseLive } from '@/infrastructure/database/drizzle/layer'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { recentKeysByMark } from '@/infrastructure/storage/local-store-preparation'
import {
  owedEntriesOn,
  owedPerStore,
  removeOwedEntries,
} from '@/infrastructure/storage/owed-ledger'
import {
  canonicalStoreIdentity,
  configuredLocalDirectory,
  configuredStore,
} from '@/infrastructure/storage/store-identity'
import { marksPresentIn, writeLocalMark } from '@/infrastructure/storage/store-mark'
import { recordsPerStore, rekeyStoreRecords } from '@/infrastructure/storage/store-rekey'

/**
 * The owed-deletes ledger of the install this host would boot (`sovrium
 * storage`): the database `DATABASE_URL` names, else the SQLite file of the
 * data directory, opened for the command and closed with it, and the store
 * the `STORAGE_*` variables name, read as the server reads them at boot.
 */

const attempt = <A>(action: string, run: () => Promise<A>, recorded?: true) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new OwedDeletesLedgerError({ action, cause, ...(recorded === true ? { recorded } : {}) }),
  })

/**
 * Write the mark naming `store` into the configured local folder, created
 * exclusively; fails when it cannot, or when another store's mark got there
 * first. It runs once the audit entry is committed, so its failure says so.
 */
const writeConfiguredMark = (store: string) =>
  attempt(
    'write the store mark of the upload folder',
    async () => {
      const directory = configuredLocalDirectory()
      if (directory === undefined) throw new Error('no local upload folder is configured')
      const written = await writeLocalMark(directory, store)
      if (written.kind !== 'mark' || written.identity !== store) {
        throw Object.assign(new Error('the upload folder keeps another store mark'), {
          code: 'MARK_TAKEN',
        })
      }
      return directory
    },
    true
  )

export const OwedDeletesLedgerLive = Layer.effect(
  OwedDeletesLedger,
  Effect.gen(function* () {
    const { client, dialect } = yield* Database
    return OwedDeletesLedger.of({
      configuredStore: Effect.sync(() => configuredStore()?.identity),
      canonicalStore: canonicalStoreIdentity,
      countsPerStore: attempt('read the owed file deletes', () => owedPerStore(client)),
      entriesOn: (store) =>
        attempt('read the owed file deletes', () => owedEntriesOn(client, store)),
      forget: (entries, audit) =>
        withPromiseTransaction(
          client,
          async (tx) => {
            const removed = await removeOwedEntries(tx, entries)
            await appendAuditEntryOrFail({ tx, dialect }, audit)
            return removed
          },
          (cause) => new OwedDeletesLedgerError({ action: 'forget the owed file deletes', cause })
        ),
      isStoreMark,
      recordsPerStore: attempt('read the stored files and owed deletes', () =>
        recordsPerStore(client)
      ),
      move: (from, to, audit) =>
        withPromiseTransaction(
          client,
          async (tx) => {
            const moved = await rekeyStoreRecords(tx, { from, to, files: true })
            await appendAuditEntryOrFail({ tx, dialect }, audit)
            return moved
          },
          (cause) => new OwedDeletesLedgerError({ action: 'move the records of the store', cause })
        ),
      configuredFolderMarks: attempt('read the files of the upload folder', async () => {
        const directory = configuredLocalDirectory()
        if (directory === undefined) return []
        const presence = marksPresentIn(directory, await recentKeysByMark(client))
        return presence.map((mark) => ({ store: mark.store, files: mark.present }))
      }),
      markConfiguredFolder: (store, audit) =>
        Effect.gen(function* () {
          // The entry is committed before the mark: a mark with no entry is an unrecorded change.
          yield* withPromiseTransaction(
            client,
            (tx) => appendAuditEntryOrFail({ tx, dialect }, audit),
            (cause) => new OwedDeletesLedgerError({ action: 'record the move', cause })
          )
          return yield* writeConfiguredMark(store)
        }),
    })
  })
).pipe(Layer.provide(DatabaseLive))
