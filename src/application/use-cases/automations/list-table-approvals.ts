/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The approval requests raised on one whole table, newest first: what
 * `GET /api/tables/{table}/approvals` answers to a reader of the table. Each
 * holds every table the request is raised on; the route names to the reader
 * only those she may read. The caller's read access to the
 * table is judged by the route before this runs; this program only reads the
 * requests.
 */

import { Effect } from 'effect'
import {
  AutomationApprovalRepository,
  type TableApprovalListRow,
} from '@/application/ports/repositories/automations/automation-approval-repository'

/** The requests raised on `table`. */
export const listTableApprovals = (table: string) =>
  Effect.gen(function* () {
    const repo = yield* AutomationApprovalRepository
    const rows: readonly TableApprovalListRow[] = yield* repo.listTableRequests(table)
    return rows
  }).pipe(
    Effect.withSpan('automations.list-table-approvals', { attributes: { 'table.name': table } })
  )
