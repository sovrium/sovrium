/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The waiting proposals of a person's authored records, for her export.
 *
 * A reviewed AI field (`review: true`) holds what the model proposed beside
 * the record, never in it: the export carries it as `proposals`, keyed by
 * field, beside the record's `fields`. Only for the fields the export's reader
 * may read together with every one of their sources (the route names them),
 * as a proposal is shown to no one else.
 */

import { Effect, Option } from 'effect'
import { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AccountDatabaseError } from '@/application/ports/repositories/auth/account-repository'
import type { AuthoredRecord } from './account-export-shaping'
import type { AuthoredTableCandidate } from '@/application/ports/repositories/auth/account-repository'

/** One table's authored records, with the proposals they carry. */
const withTableProposals = (
  candidate: AuthoredTableCandidate | undefined,
  records: readonly AuthoredRecord[]
): Effect.Effect<readonly AuthoredRecord[], AccountDatabaseError> =>
  Effect.gen(function* () {
    const scope = candidate?.proposals
    if (scope === undefined || scope.fields.length === 0 || records.length === 0) return records
    const store = yield* Effect.serviceOption(AiComputeStatusRepository)
    if (Option.isNone(store)) return records
    const statuses = yield* store.value
      .readStatusesForRecords(
        scope.appId,
        scope.tableName,
        records.map((record) => record.recordId)
      )
      .pipe(Effect.mapError((cause) => new AccountDatabaseError({ cause })))
    const carried = new Set(scope.fields)
    return records.map((record) => {
      const waiting = Object.entries(statuses.get(record.recordId) ?? {}).flatMap(
        ([field, status]) =>
          carried.has(field) && status.status === 'proposed' && status.proposal !== undefined
            ? [[field, status.proposal] as const]
            : []
      )
      return waiting.length === 0 ? record : { ...record, proposals: Object.fromEntries(waiting) }
    })
  })

/**
 * The authored records, each carrying the waiting proposals of the fields its
 * table's candidate names. A status that cannot be read fails the export: an
 * export that silently left them out would deny holding them.
 */
export const withAuthoredProposals = (
  tables: readonly AuthoredTableCandidate[],
  records: readonly AuthoredRecord[]
): Effect.Effect<readonly AuthoredRecord[], AccountDatabaseError> =>
  Effect.gen(function* () {
    const tableNames = [...new Set(records.map((record) => record.tableSlug))]
    const perTable = yield* Effect.forEach(tableNames, (tableName) =>
      withTableProposals(
        tables.find((table) => table.tableName === tableName),
        records.filter((record) => record.tableSlug === tableName)
      )
    )
    const byKey = new Map(
      perTable.flat().map((record) => [`${record.tableSlug}\u0000${record.recordId}`, record])
    )
    return records.map(
      (record) => byKey.get(`${record.tableSlug}\u0000${record.recordId}`) ?? record
    )
  }).pipe(Effect.withSpan('account.with-authored-proposals'))
