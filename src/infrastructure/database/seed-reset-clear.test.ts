/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { removeFilesNotNamedIn } from './seed-reset-clear'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { Context } from 'effect'

/** A catalog of `keys`, recording every key a delete is asked for. */
const catalogOf = (keys: readonly string[]) => {
  const deleted: string[] = []
  const storage = {
    list: () => Effect.succeed(keys),
    catalogBuckets: (listed: readonly string[]) =>
      Effect.succeed(new Map(listed.map((key) => [key, undefined] as const))),
    delete: (key: string) =>
      Effect.sync(() => {
        deleted.push(key)
      }),
  } as unknown as Context.Service.Shape<typeof StorageService>
  return { storage, deleted }
}

describe('removeFilesNotNamedIn', () => {
  test('removes the files no surviving row names, and keeps the named ones', async () => {
    const { storage, deleted } = catalogOf(['a-photo.png', 'b-kept.pdf'])
    const removed = await Effect.runPromise(
      removeFilesNotNamedIn(storage, '[{"file":"b-kept.pdf"}]')
    )
    expect(removed).toBe(1)
    expect(deleted).toEqual(['a-photo.png'])
  })

  test('never removes a file a signing request holds as evidence, named or not', async () => {
    const mark = 'signature-evidence/requests/0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c/employee.png'
    const inline = 'signature-evidence/0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c.png'
    const { storage, deleted } = catalogOf([mark, inline])
    // The chain names the mark only inside its canonical bytes, spelled as numbers.
    await Effect.runPromise(removeFilesNotNamedIn(storage, '[{"canonical_bytes":{"0":123}}]'))
    // A mark captured on a record follows its record: an unnamed one goes.
    expect(deleted).toEqual([inline])
  })
})
