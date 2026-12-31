/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a caller may be told that her write was refused over a taken
 * `unique` value — the records API's answer, for the caller its routes resolve.
 *
 * She may when she could read the value on every record holding it: the very
 * read `GET /records/:id` of that record would grant — the table's read gate
 * over her effective roles (and, under row-level rules, her `user_access`
 * roles), her row-level read rule, and the field-level read of the unique
 * field. Anyone else is answered as for a write out of her reach. The decision
 * is `uniqueConflictAnswerProgram`'s; this program gathers who the caller is.
 *
 * Both doors that answer a person's write ask it: the records API
 * (`unique-conflict-mask.ts`) and the AI chat's write gate.
 */

import { Effect } from 'effect'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { rowPassesRule } from '@/domain/models/app/tables/row-level-write-decision-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { resolveRowRuleCaller, type RequestCaller } from './permissions/authorization-caller'
import { authorizeRead, judgeTableGrant } from './permissions/authorize-record-verbs'
import { uniqueConflictAnswerProgram, type UniqueWrite } from './unique-conflict-answer-program'
import { buildEffectiveRoles } from './user-groups'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App, Table } from '@/domain/models/app'

/**
 * Whether the caller may be answered the conflict a taken unique value raised
 * on `write` to `table`; `false` means she is answered the out-of-reach `404`.
 */
export const callerMaySeeUniqueConflict = Effect.fn('tables.caller-may-see-unique-conflict')(
  function* (input: {
    readonly session: Readonly<UserSession>
    readonly app: App
    readonly table: Table
    readonly write: UniqueWrite
    readonly caller: RequestCaller
    /** The table passwords a visitor who is not signed in has unlocked on a page. */
    readonly unlockedReadPasswords?: ReadonlySet<string>
  }) {
    const { session, app, table, write, caller, unlockedReadPasswords } = input
    const guard = yield* resolveRowRuleCaller(session, caller, table, app)
    const readVerdict =
      guard === undefined
        ? judgeTableGrant(table, 'read', {
            effectiveRoles: buildEffectiveRoles(caller.userRole, caller.userGroups),
            allTables: app,
            signedOut: isGuestSession(session.userId),
            unlockedReadPasswords,
          })
        : yield* authorizeRead(table, { ...guard, unlockedReadPasswords })
    const rules = table.rowLevelPermissions
    const rowReadable =
      guard === undefined || rules === undefined || guard.current.isUnrestricted === true
        ? undefined
        : (stored: Readonly<Record<string, unknown>>) =>
            rowPassesRule(rules, 'read', readStoredValues(table, stored), guard.current)
    const answer = yield* uniqueConflictAnswerProgram({
      session,
      app,
      table,
      write,
      reader: {
        role: caller.userRole,
        groups: caller.userGroups,
        readsTable: readVerdict._tag === 'Allowed',
        rowReadable,
      },
    })
    return answer === 'conflict'
  }
)
