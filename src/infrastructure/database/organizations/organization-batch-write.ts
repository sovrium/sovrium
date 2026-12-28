/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { withPromiseTransaction } from '../transaction'
import { openOrganizationsAmong } from './organization-hold'
import type { PortableDb } from '../drizzle/db'
import type { DatabaseService } from '../drizzle/layer'

/** A row of a batch, and the customer organisation it is filed in, when there is one. */
interface FiledRow {
  readonly organizationId?: string | undefined
}

/**
 * Write a batch of rows that may be filed in several customer organisations,
 * leaving out those of one whose erasure has begun: the work that writes them
 * serves every organisation at once, and goes on with the others. A batch
 * naming none is written on `client` as it is.
 */
export const writeRowsStillOpen = <Row extends FiledRow, E>(
  { client, dialect }: DatabaseService,
  rows: readonly Row[],
  write: (db: PortableDb, rows: readonly Row[]) => Promise<unknown>,
  onFailure: (cause: unknown) => E
): Effect.Effect<void, E> => {
  const named = [...new Set(rows.flatMap(({ organizationId }) => organizationId ?? []))]
  const written =
    named.length === 0
      ? Effect.tryPromise({ try: () => write(client, rows), catch: onFailure })
      : withPromiseTransaction(
          client,
          async (tx) => {
            const open = await openOrganizationsAmong(tx, dialect, named)
            const kept = rows.filter(
              ({ organizationId }) => organizationId === undefined || open.has(organizationId)
            )
            return kept.length === 0 ? undefined : write(tx, kept)
          },
          onFailure
        )
  return Effect.asVoid(written)
}
