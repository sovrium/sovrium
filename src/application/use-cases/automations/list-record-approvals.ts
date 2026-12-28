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
 * this runs; this program only reads the requests, those of the caller's
 * organisation when the record is shared by several, each message as the page of
 * its run reads.
 */

import { Effect } from 'effect'
import {
  AutomationApprovalRepository,
  type RecordReference,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import { requestsAsTheirRunsRead } from './request-message'
import type { App } from '@/domain/models/app'

/** The requests raised on `record`. */
export const listRecordApprovals = (app: App, record: RecordReference) =>
  Effect.gen(function* () {
    const repo = yield* AutomationApprovalRepository
    return yield* requestsAsTheirRunsRead(app, yield* repo.listRecordRequests(record))
  }).pipe(
    Effect.withSpan('automations.list-record-approvals', {
      attributes: { 'table.name': record.table },
    })
  )
