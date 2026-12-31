/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import {
  OwedDeletesLedger,
  type FolderStoreFiles,
} from '@/application/ports/services/owed-deletes-ledger'
import { moveStore } from './store-move-programs'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

const PROOFS = 'local:9b8c7d6e-5f4a-4b3c-8d2e-1f0a9b8c7d6e'
const CONTRACTS = 'local:2e3f4a5b-6c7d-4e8f-9a0b-1c2d3e4f5a6b'
const FOLDER = 'local:/srv/atelier/.sovrium/storage'

const isMark = (store: string): boolean => /^local:[0-9a-f-]{36}$/.test(store)

/**
 * A ledger whose configured store is a folder with no mark yet, holding the
 * files of `present`, and on which the proofs store has 3 files and 1 owed
 * delete. It records the audit entry and the mark it was asked to write.
 */
const fakeLedger = (present: readonly FolderStoreFiles[]) => {
  const marked: { store: string; audit: Readonly<AuditLogEntry> }[] = []
  const service = OwedDeletesLedger.of({
    configuredStore: Effect.succeed(FOLDER),
    canonicalStore: (store) => store,
    countsPerStore: Effect.die('unexpected countsPerStore'),
    entriesOn: () => Effect.die('unexpected entriesOn'),
    forget: () => Effect.die('unexpected forget'),
    isStoreMark: isMark,
    recordsPerStore: Effect.succeed([{ store: PROOFS, files: 3, owed: 1 }]),
    move: () => Effect.die('unexpected move'),
    configuredFolderMarks: Effect.succeed(present),
    markConfiguredFolder: (store, audit) =>
      Effect.sync(() => {
        marked.push({ store, audit })
        return '/srv/atelier/.sovrium/storage'
      }),
  })
  return { service, marked }
}

const run = (service: ReturnType<typeof fakeLedger>['service']) =>
  Effect.runPromiseExit(
    moveStore({ store: PROOFS, confirm: () => Effect.succeed('yes') }).pipe(
      Effect.provideService(OwedDeletesLedger, service)
    )
  )

describe('giving a configured folder with no mark the mark of the store named', () => {
  test('a folder holding no file of any store takes the mark, and the audit entry names the folder', async () => {
    const { service, marked } = fakeLedger([])
    const exit = await run(service)
    expect(Exit.isSuccess(exit) ? exit.value : exit).toEqual({
      kind: 'marked',
      store: PROOFS,
      directory: '/srv/atelier/.sovrium/storage',
    })
    expect(marked).toHaveLength(1)
    expect(marked[0]?.store).toBe(PROOFS)
    expect(marked[0]?.audit.action).toBe('storage.store.moved')
    expect(marked[0]?.audit.resource.id).toBe(FOLDER)
    expect(marked[0]?.audit.transport).toBe('cli')
    expect(marked[0]?.audit.metadata).toEqual({ from: PROOFS, files: 3, owed: 1, marked: true })
  })

  test('a folder holding files of another store is refused, naming it, and gets no mark', async () => {
    const { service, marked } = fakeLedger([
      { store: PROOFS, files: 1 },
      { store: CONTRACTS, files: 2 },
    ])
    const exit = await run(service)
    expect(Exit.isFailure(exit)).toBe(true)
    const failure = Exit.isFailure(exit) ? exit.cause.reasons[0] : undefined
    expect(failure).toMatchObject({
      error: { reason: 'other-store', store: PROOFS, present: [{ store: CONTRACTS, files: 2 }] },
    })
    expect(marked).toEqual([])
  })
})
