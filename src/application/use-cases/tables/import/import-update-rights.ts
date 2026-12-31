/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the person importing may fill the empty fields of a record her file
 * completes: what an update of it through the records API would answer, judged
 * on the record already read and on one reading of her grants, so that a file
 * of any length costs no read per row.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { forbiddenWriteFields } from '@/domain/models/app/tables/field-write-permission-service'
import { existingRowWriteAllowed } from '@/domain/models/app/tables/row-level-write-decision-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { presentedKeyMayWrite } from '../key-record-reach'
import { tableGrantAdmits } from '../permissions/authorize-record-verbs'
import { loadSessionIdentity } from '../permissions/caller-write-authority'
import { rolesWriteRecords, withRowGrants } from '../permissions/record-write-reach'
import type { ImportContext } from './import-reach'

type Row = Readonly<Record<string, unknown>>

/** A record the file completes: the row as stored, and what it receives. */
export interface Completion {
  readonly existing: Row
  readonly change: Row
}

/** Whether each completion may be made, in order. The caller's identity is read once. */
export const mayComplete = (context: ImportContext, completions: readonly Completion[]) =>
  Effect.gen(function* () {
    const { app, tableName, reader } = context
    const table = findTableByName(app.tables, tableName)
    const refused = completions.map(() => false)
    if (completions.length === 0 || table === undefined) return refused
    const signedOut = isGuestSession(reader.session.userId)
    const identity = yield* loadSessionIdentity(app, reader.session.userId, table)
    if (identity === undefined || signedOut) return refused
    const { effectiveRoles, accountRoles } = identity
    const named = { effectiveRoles, accountRoles, allTables: app, signedOut }
    if (!tableGrantAdmits(table, 'read', named) || !tableGrantAdmits(table, 'write', named)) {
      return refused
    }
    const { userId } = reader.session
    const caller = yield* withRowGrants(table, named, userId)
    const instanceZone = instanceZoneId(yield* ProcessEnv)
    return yield* Effect.forEach(completions, ({ existing, change }) =>
      Effect.map(
        Effect.all([
          presentedKeyMayWrite(app, tableName, { op: 'update', fields: change }),
          rolesWriteRecords('write', table, caller, { userId, ids: [String(existing['id'])] }),
        ]),
        ([within, granted]) =>
          within &&
          granted &&
          forbiddenWriteFields(app, tableName, identity, change).length === 0 &&
          existingRowWriteAllowed({
            table,
            op: 'write',
            existing: readStoredValues(table, existing),
            change,
            ctx: identity.ctx,
            instanceZone,
          })
      )
    )
  }).pipe(
    Effect.withSpan('tables.may-complete', {
      attributes: { 'table.name': context.tableName, records: completions.length },
    })
  )
