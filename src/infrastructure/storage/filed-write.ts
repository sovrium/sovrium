/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { holdAuthor, writeWhileAccountExists } from '@/infrastructure/database/account-hold'
import { isSqliteDialect } from '@/infrastructure/database/drizzle/dialect-schema'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { attemptStorage, toStorageError } from './storage-attempt'
import type { StorageError } from '@/application/ports/services/storage-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { PortableQueries } from '@/infrastructure/database/drizzle/portable-db'
import type { Effect } from 'effect'

/** Whose a file is in the catalog: the customer organisation it is filed under, if any. */
type FiledUnder = string | null | undefined

/**
 * The write that first names a file of `organization` in the catalog: a claim,
 * a file filed under it, or the hold of a replacement. It is refused once the
 * erasure of the organisation has begun
 * (`database/organizations/organization-hold.ts`), before any byte is sent, so
 * the erasure finds the row or no file comes. What follows, settling the row or
 * owing its bytes a delete, is never refused: the erasure waits for it.
 *
 * `write` runs on `client` as it is for a file of no organisation.
 */
export const filedWrite = <A>(
  client: PortableDb,
  organization: FiledUnder,
  write: (db: PortableDb) => Promise<A>
): Effect.Effect<A, StorageError> =>
  organization === undefined || organization === null
    ? attemptStorage(() => write(client))
    : writeWhileAccountExists(
        { client, dialect: dialectOf(isSqliteDialect() ? 'sqlite' : 'postgres'), organization },
        undefined,
        (db) => write(db as PortableDb),
        toStorageError
      )

/** {@link filedWrite} for a file PostgreSQL keeps itself, inside the transaction storing it. */
export const holdFiledUnder = (tx: PortableQueries, organization: FiledUnder): Promise<void> =>
  holdAuthor(
    { tx, dialect: dialectOf('postgres') },
    { author: undefined, organization: organization ?? undefined }
  )
