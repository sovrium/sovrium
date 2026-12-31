/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { FilesStoredForWrite } from '@/application/ports/services/files-stored-for-write'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { carriedFilesOf, filesCarriedBy } from './run-write-files'
import { undoRunWrites } from './undo-run-writes'
import type {
  RunWriteEntry,
  RunWriteJournalMethods,
} from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { App } from '@/domain/models/app'

const scan = { key: 'scan.pdf', bucket: 'contracts' }
const app = { name: 'agency', tables: [] } as unknown as App

const carriedWhen = (noted: readonly (typeof scan)[], after: Readonly<Record<string, unknown>>) =>
  Effect.runPromise(
    filesCarriedBy(after).pipe(
      Effect.provideService(FilesStoredForWrite, {
        note: () => Effect.void,
        noteKept: Effect.void,
        noted: Effect.succeed(noted),
        noteAdmitted: () => Effect.void,
        admitted: Effect.succeed([]),
      })
    )
  )

describe('filesCarriedBy', () => {
  test('the files the write stored that the record as written names, and no other', async () => {
    const other = { key: 'other.pdf', bucket: 'contracts' }
    expect(await carriedWhen([scan, other], { contract: 'scan.pdf', name: 'x' })).toEqual([scan])
    // A file only named by the write was never noted.
    expect(await carriedWhen([], { contract: 'other.pdf' })).toEqual([])
  })
})

describe('carriedFilesOf', () => {
  test('keeps well-formed files; an entry of an older version lists none', () => {
    expect(carriedFilesOf([scan, { key: 1, bucket: 'b' }, null, 'x'])).toEqual([scan])
    expect(carriedFilesOf(undefined)).toEqual([])
  })
})

/** Undo one entry listing `scan`, ending in `outcome`; answers the files removed. */
const removedWhen = async (outcome: 'undone' | 'left' | 'gone') => {
  const removed: string[] = []
  const entry = {
    id: 'e1',
    runId: 'run-1',
    seq: 1,
    tableName: 'clients',
    recordId: '1',
    kind: 'update',
    previous: JSON.stringify({ before: {}, after: { contract: 'scan.pdf' }, files: [scan] }),
  } as unknown as RunWriteEntry
  const store = {
    listRunWrites: () => Effect.succeed([entry]),
    undoRecordWrite: () => Effect.succeed({ outcome, changes: [] }),
    clearRunWrites: () => Effect.void,
  } as unknown as RunWriteJournalMethods
  await Effect.runPromise(
    undoRunWrites({ store, runId: 'run-1', app }).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provideService(TableRepository, {
        settleRemovedFiles: () => Effect.void,
        removeFileUnlessNamed: (_app: App, { key }: { readonly key: string }) => {
          removed.push(key)
          return Effect.succeed('removed')
        },
      } as unknown as TableRepository['Service'])
    )
  )
  return removed
}

describe('undoRunWrites of a write that stored a file', () => {
  test('undone: the file goes with it', async () => {
    expect(await removedWhen('undone')).toEqual(['scan.pdf'])
  })

  test('left as it was, or taken by another server: the file stays', async () => {
    expect(await removedWhen('left')).toEqual([])
    expect(await removedWhen('gone')).toEqual([])
  })
})
