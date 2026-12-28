/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/tables/:tableId/approvals`
 *
 * The approval requests raised on one whole table, newest first, to whoever
 * may read the table: the records API's session gate, then the table's read
 * grant and the rows its list admits the caller (`refuseUnreadableTable`,
 * registered before this handler), as `GET /records` judges them. Anyone else,
 * an admin without read included, is answered 404, as an unknown table is.
 * Each request names its automation, its status, whether it freezes its
 * tables now, every table it names, the message its approvers were shown,
 * when it was raised and decided, and the display name of the approver whose
 * answer decided it. The body leaves through its published contract
 * (`approvals.ts`).
 */

import { Effect } from 'effect'
import { listTableApprovals } from '@/application/use-cases/automations/list-table-approvals'
import { buildEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import { tableApprovalsResponseSchema } from '@/domain/models/api/tables/approvals'
import { hasReadPermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import type { TableApprovalListRow } from '@/application/ports/repositories/automations/automation-approval-repository'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** The wire statuses; a stored status outside them reads as the request was cancelled. */
const WIRE_STATUSES = ['pending', 'approved', 'rejected', 'expired', 'cancelled'] as const

type WireStatus = (typeof WIRE_STATUSES)[number]

const wireStatusOf = (status: string): WireStatus =>
  (WIRE_STATUSES as readonly string[]).includes(status) ? (status as WireStatus) : 'cancelled'

/**
 * One request as the wire contract names it, read by a reader who may read
 * the tables `mayRead` admits: only those of its tables are named, and the
 * message only when she may read every table the request names.
 */
const toWireApproval = (row: TableApprovalListRow, mayRead: (table: string) => boolean) => ({
  id: row.id,
  automation: row.automationName,
  status: wireStatusOf(row.status),
  locked: row.locked,
  tables: row.tables.filter(mayRead),
  message: row.tables.every(mayRead) ? (row.message ?? '') : '',
  requestedAt: new Date(row.createdAt).toISOString(),
  ...(row.respondedAt === null ? {} : { decidedAt: new Date(row.respondedAt).toISOString() }),
  ...(row.decidedBy === null ? {} : { decidedBy: row.decidedBy }),
})

export function handleListTableApprovals(c: Context, app: App): Promise<Response> {
  const { tableName, userRole, userGroups } = getTableContext(c)
  const roles = buildEffectiveRoles(userRole, userGroups)
  const mayRead = (name: string): boolean =>
    hasReadPermissionForRoles(
      app.tables?.find((table) => table.name === name),
      roles,
      app
    )
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const rows = yield* listTableApprovals(app, tableName)
        return yield* respondWith(
          c,
          Effect.succeed({ approvals: rows.map((row) => toWireApproval(row, mayRead)) }),
          tableApprovalsResponseSchema
        )
      })
    )
  )
}
