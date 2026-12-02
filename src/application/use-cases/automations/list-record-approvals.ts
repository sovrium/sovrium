/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The approval requests raised on one record, newest first: what
 * `GET /api/tables/{table}/records/{id}/approvals` answers to a reader of the
 * record. The caller's read access to the record is judged by the route before
 * this runs; this program only reads the requests.
 */

import { Effect } from 'effect'
import {
  AutomationApprovalRepository,
  type RecordApprovalListRow,
  type RecordReference,
} from '@/application/ports/repositories/automations/automation-approval-repository'

/** The requests raised on `record`. */
export const listRecordApprovals = (record: RecordReference) =>
  Effect.gen(function* () {
    const repo = yield* AutomationApprovalRepository
    const rows: readonly RecordApprovalListRow[] = yield* repo.listRecordRequests(record)
    return rows
  }).pipe(
    Effect.withSpan('automations.list-record-approvals', {
      attributes: { 'table.name': record.table },
    })
  )
