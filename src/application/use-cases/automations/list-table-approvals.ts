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
 * requests, each message as the page of its run reads.
 */

import { Effect } from 'effect'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { requestsAsTheirRunsRead } from './request-message'
import type { App } from '@/domain/models/app'

/** The requests raised on `table`. */
export const listTableApprovals = (app: App, table: string) =>
  Effect.gen(function* () {
    const repo = yield* AutomationApprovalRepository
    return yield* requestsAsTheirRunsRead(app, yield* repo.listTableRequests(table))
  }).pipe(
    Effect.withSpan('automations.list-table-approvals', { attributes: { 'table.name': table } })
  )
