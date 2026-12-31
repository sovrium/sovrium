/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { StorageService, type StorageError } from '@/application/ports/services/storage-service'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { StoredFileFacts } from '@/application/ports/services/stored-file-owner'

/**
 * How many keys one read of the catalogue names. A statement takes a bounded
 * number of values (32,766 on SQLite, 65,535 on PostgreSQL), and a write may
 * name more files than that.
 */
export const KEYS_PER_CATALOG_READ = 1000

/**
 * What the catalogue records about each of `keys` in `bucket`: one read per
 * list of {@link KEYS_PER_CATALOG_READ}, never one per key, a repeated key
 * asked once. A key the bucket does not hold is absent.
 */
export const storedFileFactsOf = (
  bucket: string,
  keys: readonly string[]
): Effect.Effect<
  ReadonlyMap<string, StoredFileFacts>,
  StorageError,
  StorageService | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    const distinct = [...new Set(keys)]
    const lists = Array.from(
      { length: Math.ceil(distinct.length / KEYS_PER_CATALOG_READ) },
      (_, at) => distinct.slice(at * KEYS_PER_CATALOG_READ, (at + 1) * KEYS_PER_CATALOG_READ)
    )
    const read = yield* Effect.forEach(lists, (list) => storage.catalogFacts(list, bucket))
    return new Map(read.flatMap((facts) => [...facts]))
  }).pipe(Effect.withSpan('storage.file-facts-of'))
