/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { noteFileStoredForWrite } from '@/application/ports/services/files-stored-for-write'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { reportCommittedRows } from '@/application/ports/services/record-change-feed'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { failed, runBatchItems, type ItemResult } from './batch-loop'

/** An item that stores its file, then writes its record or is refused by the table. */
const contract = (item: unknown): Effect.Effect<ItemResult> =>
  Effect.gen(function* () {
    const { label, taken } = item as { readonly label: string; readonly taken: boolean }
    yield* noteFileStoredForWrite({ key: `${label}.pdf`, bucket: 'contracts' })
    if (taken) return failed('Resource already exists')
    yield* reportCommittedRows([{ tableName: 'contracts', event: 'insert', recordId: label }])
    return { kind: 'created' }
  })

/** The tally of a batch, and the files the store was asked to remove. */
const run = async (continueOnItemError: boolean) => {
  const removed: string[] = []
  const storage = {
    delete: (key: string) =>
      Effect.sync(() => {
        removed.push(key)
      }),
  } as unknown as StorageService['Service']
  const items = [
    { label: 'lease-12', taken: false },
    { label: 'lease-13', taken: true },
    { label: 'lease-14', taken: false },
  ]
  const tally = await Effect.runPromise(
    runBatchItems({ items, continueOnItemError, runItem: contract }).pipe(
      Effect.provideService(StorageService, storage),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { created: tally.created, failed: tally.failed, removed }
}

describe('runBatchItems', () => {
  test('a refused item leaves no file, and the items written keep theirs', async () => {
    expect(await run(true)).toEqual({ created: 2, failed: 1, removed: ['lease-13.pdf'] })
  })

  test('the same holds when the batch stops at the refused item', async () => {
    expect(await run(false)).toEqual({ created: 1, failed: 1, removed: ['lease-13.pdf'] })
  })
})
