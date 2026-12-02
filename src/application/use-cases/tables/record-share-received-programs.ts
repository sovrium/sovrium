/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The shares naming the caller (`GET /api/shares`), and the boot sweep of the
 * shares of tables that no longer share.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { RecordShareRepository } from '@/application/ports/repositories/tables/record-share-repository'
import { accessOfShare } from '@/application/use-cases/tables/record-share-access'
import {
  readerOf,
  recordLabelFor,
  type ShareCaller,
} from '@/application/use-cases/tables/record-share-programs'
import { declaresShare } from '@/domain/models/app/tables/record-share-rule-service'
import type { App, Table } from '@/domain/models/app'
import type { ShareLevel } from '@/domain/models/app/tables/record-share-service'

const iso = (date: Readonly<Date> | null): string | null =>
  date === null ? null : date.toISOString()

/** One share naming the caller, as `GET /api/shares` answers it. */
export interface ReceivedShare {
  readonly table: string
  readonly recordId: string
  readonly label: string
  readonly level: ShareLevel
  readonly sharedBy: { readonly name: string }
  readonly expiresAt: string | null
}

/** `GET /api/shares`: the live shares naming the caller, as a person or through a group. */
export const listReceivedSharesProgram = Effect.fn('tables.record-share.received')(function* (
  app: App,
  caller: ShareCaller,
  fallbackLabel: string
) {
  const repo = yield* RecordShareRepository
  const stored = yield* repo.listNaming({ userId: caller.userId, groups: caller.groups })
  const auth = yield* AuthRepository
  const received = yield* Effect.forEach(
    stored,
    (share) =>
      Effect.gen(function* () {
        const table = app.tables?.find((t) => t.name === share.tableName)
        if (table === undefined || !declaresShare(table)) return []
        const access = yield* accessOfShare(app, table, share)
        if (access === undefined) return []
        const people = [readerOf(app, caller), ...access.sharer.chain]
        const label = yield* recordLabelFor(app, table, share.recordId, people)
        // effect-swallow: a sharer who cannot be named is named by nothing.
        const contact = yield* Effect.orElseSucceed(
          auth.findUserContactById(share.sharedBy),
          () => undefined
        )
        const entry: ReceivedShare = {
          table: table.name,
          recordId: share.recordId,
          label: label ?? fallbackLabel,
          level: share.level,
          sharedBy: { name: contact?.name ?? '' },
          expiresAt: iso(share.expiresAt),
        }
        return [entry]
      }),
    { concurrency: 1 }
  )
  return received.flat()
})

/**
 * Delete every share of a table whose config no longer declares
 * `permissions.share` (or no longer exists): they were inert from the moment
 * the key left, and turning sharing back on starts with none. Run at a
 * server's boot only.
 */
export const sweepRecordShares = Effect.fn('tables.record-share.sweep')(function* (
  tables: readonly Table[]
) {
  const repo = yield* RecordShareRepository
  yield* repo.removeOutside(tables.filter(declaresShare).map((table) => table.name))
})
