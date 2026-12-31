/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/tables/:tableId/records/:recordId/approvals`
 *
 * The approval requests raised on one record, newest first, to whoever may
 * read the record: the records API's session gate first, then the table's
 * read grant, its row-level read rule and the caller's list, as
 * `GET /records/:recordId` judges them. Anyone else, and a record that does
 * not exist, is answered 404, as the record read answers. Each request names
 * its automation, its status, whether it locks the record, the message its
 * approvers were shown, when it was raised and decided, and the display name
 * of the approver whose answer decided it. The body leaves through its
 * published contract (`approvals.ts`).
 */

import { Effect } from 'effect'
import { listRecordApprovals } from '@/application/use-cases/automations/list-record-approvals'
import { recordApprovalsResponseSchema } from '@/domain/models/api/tables/approvals'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { readCallerRecord } from './record-call-handler'
import type { RecordApprovalListRow } from '@/application/ports/repositories/automations/automation-approval-repository'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** The wire statuses; a stored status outside them reads as the request was cancelled. */
const WIRE_STATUSES = ['pending', 'approved', 'rejected', 'expired', 'cancelled'] as const

type WireStatus = (typeof WIRE_STATUSES)[number]

const wireStatusOf = (status: string): WireStatus =>
  (WIRE_STATUSES as readonly string[]).includes(status) ? (status as WireStatus) : 'cancelled'

/** One request as the wire contract names it. */
const toWireApproval = (row: RecordApprovalListRow) => ({
  id: row.id,
  automation: row.automationName,
  status: wireStatusOf(row.status),
  locked: row.recordLock,
  message: row.message ?? '',
  requestedAt: new Date(row.createdAt).toISOString(),
  ...(row.respondedAt === null ? {} : { decidedAt: new Date(row.respondedAt).toISOString() }),
  ...(row.decidedBy === null ? {} : { decidedBy: row.decidedBy }),
})

export function handleListRecordApprovals(c: Context, app: App): Promise<Response> {
  const { tableName } = getTableContext(c)
  const recordId = c.req.param('recordId') ?? ''
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const record = yield* readCallerRecord(c, app, tableName, recordId)
        if (record instanceof Response) return record
        const rows = yield* listRecordApprovals(app, {
          table: tableName,
          recordId: String(record['id'] ?? recordId),
        })
        return yield* respondWith(
          c,
          Effect.succeed({ approvals: rows.map(toWireApproval) }),
          recordApprovalsResponseSchema
        )
      })
    )
  )
}
