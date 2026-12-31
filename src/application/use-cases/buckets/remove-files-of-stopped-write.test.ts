/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Ref } from 'effect'
import { AfterCommit } from '@/application/ports/contracts/after-commit'
import {
  FilesStoredForWrite,
  noteFileStoredForWrite,
} from '@/application/ports/services/files-stored-for-write'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { reportCommittedRows } from '@/application/ports/services/record-change-feed'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { removingFilesOfRefusedWrite } from './remove-files-of-stopped-write'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/** Run `program` over a store that only records what it is asked to remove. */
const removedBy = async (
  program: Effect.Effect<unknown, unknown, StorageService | OrganizationBoundary>
) => {
  const removed: string[] = []
  const storage = {
    delete: (key: string, bucket: string) =>
      Effect.sync(() => {
        removed.push(`${bucket}/${key}`)
      }),
  } as unknown as StorageService['Service']
  await Effect.runPromiseExit(
    program.pipe(Effect.provideService(StorageService, storage), withinReach(NEUTRAL_REACH))
  )
  return removed.toSorted()
}

const stored = Effect.forEach(['scan.pdf', 'photo.png'], (key) =>
  noteFileStoredForWrite({ key, bucket: 'cases' })
)
const kept = Effect.flatMap(FilesStoredForWrite, (files) => files.noteKept)
const BOTH = ['cases/photo.png', 'cases/scan.pdf']

describe('removingFilesOfRefusedWrite', () => {
  test('removes what a refused submission stored, whether it failed or was answered', async () => {
    const failed = stored.pipe(Effect.andThen(Effect.fail('an answer was refused')))
    expect(await removedBy(removingFilesOfRefusedWrite(failed))).toEqual(BOTH)
    expect(await removedBy(removingFilesOfRefusedWrite(stored))).toEqual(BOTH)
  })

  test('keeps the files of a submission that was kept, whatever a later step does', async () => {
    const later = stored.pipe(
      Effect.andThen(kept),
      Effect.andThen(Effect.fail('its mail could not be sent'))
    )
    expect(await removedBy(removingFilesOfRefusedWrite(later))).toEqual([])
  })

  test('a run cut short from outside is no refusal', async () => {
    const cut = stored.pipe(Effect.andThen(Effect.interrupt))
    expect(await removedBy(removingFilesOfRefusedWrite(cut))).toEqual([])
  })
})

/** One committed change of a contract, as a repository reports it. */
const change = (event: 'insert' | 'update' | 'delete') =>
  reportCommittedRows([{ tableName: 'contracts', event, recordId: '7' }])

/**
 * `write` made inside one transaction that then commits or rolls back: what it
 * keeps for the commit runs then, or never.
 */
const inOneTransaction = (write: Effect.Effect<unknown>, commits: boolean) =>
  Effect.gen(function* () {
    const released = yield* Ref.make<readonly Effect.Effect<void>[]>([])
    yield* write.pipe(
      Effect.provideService(AfterCommit, {
        defer: () => Effect.void,
        deferFirst: (first) => Ref.update(released, (works) => [...works, first]),
      })
    )
    if (!commits) return yield* Effect.fail('a child row was refused')
    return yield* Effect.flatMap(Ref.get(released), (works) => Effect.all(works))
  })

describe('a record write under removingFilesOfRefusedWrite', () => {
  test('a record created or changed keeps its files, though a later step fails', async () => {
    const mailFails = Effect.fail('its mail could not be sent')
    for (const event of ['insert', 'update'] as const) {
      const written = stored.pipe(Effect.andThen(change(event)), Effect.andThen(mailFails))
      expect(await removedBy(removingFilesOfRefusedWrite(written))).toEqual([])
    }
  })

  test('a deleted row keeps no file', async () => {
    const deleted = stored.pipe(Effect.andThen(change('delete')))
    expect(await removedBy(removingFilesOfRefusedWrite(deleted))).toEqual(BOTH)
  })

  test('a record written with others is kept when they all commit, and only then', async () => {
    const write = stored.pipe(Effect.andThen(change('insert')))
    const committed = inOneTransaction(write, true).pipe(Effect.andThen(Effect.fail('its echo')))
    expect(await removedBy(removingFilesOfRefusedWrite(committed))).toEqual([])
    const undone = inOneTransaction(write, false)
    expect(await removedBy(removingFilesOfRefusedWrite(undone))).toEqual(BOTH)
  })
})
