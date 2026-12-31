/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One record's permissions, as the operator console's Permissions tab reads
 * them (`GET /api/admin/tables/:table/records/:recordId/access`): for every
 * role the app declares, and for every person a scope-table grant names on the
 * record, whether she reads, changes and deletes it and which fields she reads
 * and may set.
 *
 * The verdicts are `evaluateRecordAccess`, which composes the evaluators the
 * records API asks; this program only reads what they need: the record as
 * stored, and — on a scope table — the grants naming it, each holder's role,
 * groups and row-rule context, through the same ports the records API reads
 * them through. Nothing is written, and the answer carries no field value.
 */

import { Effect } from 'effect'
import { listReadableGrants } from '@/application/use-cases/tables/list-readable-grants'
import { resolveAuthorizationCaller } from '@/application/use-cases/tables/permissions/authorization-caller'
import { rawGetRecordProgram } from '@/application/use-cases/tables/read-record-programs'
import { getUserGroups, tableEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  declaredRolesHighestFirst,
  evaluateRecordAccess,
  roleReader,
} from '@/domain/models/app/tables/record-access-service'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import { logError } from '@/infrastructure/logging/logger'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { ReadableGrant } from '@/application/use-cases/tables/list-readable-grants'
import type {
  RecordAccessGrant,
  RecordAccessResponse,
} from '@/domain/models/api/admin/tables/record-access'
import type { App, Table } from '@/domain/models/app'

/** The answer: the permissions, or a table or record that is not there. */
export type RecordAccessOutcome =
  { readonly _tag: 'Found'; readonly body: RecordAccessResponse } | { readonly _tag: 'NotFound' }

const NOT_FOUND: RecordAccessOutcome = { _tag: 'NotFound' }

type Row = Readonly<Record<string, unknown>>

/**
 * The record as stored, or `undefined` when it is not there. A read that
 * fails answers as a missing record — logged, since a fault is not an absence.
 */
const storedRecord = (
  session: Pick<UserSession, 'userId'>,
  app: App,
  table: Table,
  recordId: string
): Effect.Effect<Row | undefined, never, TableRepository | OrganizationBoundary> =>
  rawGetRecordProgram(session as UserSession, table.name, recordId, app).pipe(
    Effect.map((row) => row ?? undefined),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[admin] record access: the record could not be read', cause))
    ),
    // effect-swallow: logged above; an unreadable record answers as a missing one (S1 anti-enumeration).
    Effect.orElseSucceed(() => undefined)
  )

/** One grant-holder's row: the person's own role, groups and context, and her grants here. */
const grantRow = (
  app: App,
  table: Table,
  record: { readonly id: string; readonly row: Row },
  held: { readonly grant: ReadableGrant; readonly recordGrantRoles: readonly string[] }
) =>
  Effect.gen(function* () {
    const { grant, account } = held.grant
    if (account === undefined) return []
    const role = yield* getUserRole(grant.userId, app)
    const groups = yield* getUserGroups(grant.userId)
    const caller = yield* resolveAuthorizationCaller(
      { userId: grant.userId },
      { userRole: role, userGroups: groups },
      table,
      app
    )
    const entry = evaluateRecordAccess(app, table, record, {
      role,
      groups,
      // On this record, the roles of the grants naming it count beside her account's own.
      effectiveRoles: tableEffectiveRoles(table, {
        role,
        groups,
        accessRoles: held.recordGrantRoles,
      }),
      recordGrantRoles: held.recordGrantRoles,
      person: caller.current,
    })
    const row: RecordAccessGrant = {
      userName: account.name,
      userEmail: account.email,
      role: grant.role,
      ...entry,
    }
    return [row]
  })

/** One row per grant naming the record, on a scope table; none on any other table. */
const grantRows = (app: App, table: Table, record: { readonly id: string; readonly row: Row }) =>
  Effect.gen(function* () {
    if (!(app.auth?.scopeTables ?? []).includes(table.name)) return []
    const grants = yield* listReadableGrants(app, { tableSlug: table.name, recordId: record.id })
    const rows = yield* Effect.forEach(grants, (grant) =>
      grantRow(app, table, record, {
        grant,
        recordGrantRoles: grants
          .filter((other) => other.grant.userId === grant.grant.userId)
          .map((other) => other.grant.role),
      })
    )
    return rows.flat()
  })

/**
 * Read one record's permissions — see the module note. A table the app does
 * not declare and a record that is not there are both `NotFound`.
 */
export const readRecordAccess = Effect.fn('admin.read-record-access')(function* (input: {
  readonly app: App
  /** The administrator reading — the store reads the row on her behalf. */
  readonly session: Pick<UserSession, 'userId'>
  readonly tableName: string
  readonly recordId: string
}) {
  const { app, session, tableName, recordId } = input
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  // A table held in an outside database has no stored row to weigh.
  if (table === undefined || isOutsideTable(table)) return NOT_FOUND
  const row = yield* storedRecord(session, app, table, recordId)
  if (row === undefined) return NOT_FOUND
  const record = { id: String(row['id'] ?? recordId), row }
  const roles = declaredRolesHighestFirst(app).map((role) => ({
    role,
    ...evaluateRecordAccess(app, table, record, roleReader(role)),
  }))
  const grants = yield* grantRows(app, table, record)
  const outcome: RecordAccessOutcome = {
    _tag: 'Found',
    body: { table: table.name, recordId: record.id, roles, grants },
  }
  return outcome
})
