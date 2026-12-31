/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The single-record ADDRESS rule, in the one module every single-record verb
 * imports. `/records/:recordId` spends one path segment on identity, so EVERY
 * verb below it — read, update, restore, delete — has to refuse a table that
 * has no single-value address, and refuse it identically on both engines. Five programs across three modules call it. One
 * definition is what makes the two engines agree; a second copy is how they stop
 * agreeing, silently, with a 500 on one and a 400 on the other.
 *
 * It opens a span, which a guard doing no I/O otherwise would not earn:
 * `Effect Span Census` fails any Effect-returning use-case export that opens
 * none, and this one cannot stop being exported — the three modules that raise
 * the refusal are what the split created. The span is cheap and not useless:
 * a composite-keyed table's refusal shows in the trace, not as a bare 400.
 */

import { Effect } from 'effect'
import { ValidationError } from '@/domain/errors'
import { singleRecordAddressRefusal } from '@/domain/models/app/tables/single-record-address'
import type { App } from '@/domain/models/app'

/**
 * Refuse a single-record verb whose table has no single-value record address.
 *
 * `/records/:recordId` spends one path segment on identity and every verb below
 * resolves it as `WHERE id = :recordId`, but a table keyed on a composite of
 * its own columns has no `id` column at all — so the statement names a column
 * that is not there, and the two engines then fail it differently (SQLite a
 * hard `no such column` surfaced as 500; PostgreSQL SQLSTATE 42703, sanitized
 * into a 400 that blames the caller for a column the server chose).
 *
 * Raised from the declared config BEFORE any statement is built, so both
 * engines answer alike by never reaching the database.
 *
 * A caller that supplies no `app` (an automation write) gets no refusal. The
 * rule lives in the domain and delegates to `tableHasIdColumn`, the mirror of
 * the DDL layer's `needsAutomaticIdColumn`, so it is not a fresh copy.
 */
export const refuseWhenNoSingleIdAddress = (
  app: App | undefined,
  tableName: string
): Effect.Effect<void, ValidationError> => {
  const refusal = singleRecordAddressRefusal(app, tableName)
  return (refusal ? Effect.fail(new ValidationError(refusal)) : Effect.void).pipe(
    Effect.withSpan('tables.refuse-when-no-single-id-address')
  )
}
