/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a change made through a share is one the people it comes from could
 * make themselves, judged at this request.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { asColleague } from '@/application/use-cases/tables/caller-reach'
import { resolveAuthorizationCaller } from '@/application/use-cases/tables/permissions/authorization-caller'
import {
  authorizeRead,
  authorizeUpdate,
} from '@/application/use-cases/tables/permissions/authorize-record-verbs'
import { rawGetRecordProgram } from '@/application/use-cases/tables/read-record-programs'
import {
  sharerSession,
  type AccessRequirements,
} from '@/application/use-cases/tables/record-share-access'
import { getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { rowAsKept } from '@/domain/models/app/tables/row-level-write-decision-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import type { App, Table } from '@/domain/models/app'

/** One holder's row rule, judged on the record before and after the change. */
const holderKeepsChange = (
  app: App,
  table: Table,
  target: {
    readonly userId: string
    readonly recordId: string
    readonly change: Readonly<Record<string, unknown>>
  }
) =>
  Effect.gen(function* () {
    const { userId, recordId, change } = target
    // effect-swallow: a role that cannot be read keeps nothing (fail closed).
    const role = yield* Effect.orElseSucceed(getUserRole(userId, app), () => '')
    const groups = yield* getUserGroups(userId)
    const session = sharerSession(userId)
    // effect-swallow: a row that cannot be read is no record to change (fail closed).
    const row = yield* Effect.orElseSucceed(
      rawGetRecordProgram(session, table.name, recordId, app),
      () => null
    )
    if (row === null) return false
    const caller = yield* resolveAuthorizationCaller(
      session,
      { userRole: role, userGroups: groups },
      table,
      app
    )
    const update = yield* authorizeUpdate(table, caller, {
      ...{ kind: 'record', session, tableName: table.name, recordId, app },
      change: { ...change },
    })
    if (update._tag !== 'Allowed') return false
    const zone = instanceZoneId(yield* ProcessEnv)
    const after = yield* authorizeRead(
      table,
      caller,
      rowAsKept(table, readStoredValues(table, row), change, zone)
    )
    return after._tag === 'Allowed'
  }).pipe(asColleague(app, target.userId))

/**
 * Whether a change keeps the record inside the row rule of every account whose
 * own rights give the update: her read and write halves pass on the record as
 * it stands and as it would be written. No such account, no change.
 */
export const changeStaysInside = (
  app: App,
  table: Table,
  target: {
    readonly recordId: string
    readonly holders: readonly string[]
    readonly change: Readonly<Record<string, unknown>>
  }
): Effect.Effect<boolean, never, AccessRequirements> =>
  Effect.gen(function* () {
    if (target.holders.length === 0) return false
    const verdicts = yield* Effect.forEach(
      target.holders,
      (userId) => holderKeepsChange(app, table, { ...target, userId }),
      { concurrency: 1 }
    )
    return verdicts.every(Boolean)
  }).pipe(Effect.withSpan('tables.record-share.change-stays-inside'))
