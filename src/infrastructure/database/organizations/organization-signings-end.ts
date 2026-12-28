/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { appendChainEventOn, evidenceTable } from '../signature-evidence-queries'
import { endRequestFromOn, OPEN_REQUEST_STATUSES } from '../signature-request-ending'
import { executeRawOn } from '../sql/dialect-execute'
import { inList, inTurn } from '../sql/statement-slices'
import type { PortableTx } from '../drizzle/db'
import type { Dialect } from '../drizzle/layer'
import type {
  EndedSigning,
  OrganizationClosing,
} from '@/application/ports/repositories/auth/organization-lifecycle-repository'

/**
 * End the signing requests of one organisation still waiting for a signature,
 * in the caller's transaction, each as a cancel ends it: `cancelled`, with the
 * reason in its evidence and the date that evidence may go. One a signer or a
 * cancel ended first is left as it is, and so is one every signer has signed:
 * its completion is owed to them. Answers those it ended, oldest first.
 */
export const endOpenSignings = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  { organizationId, at, signings }: OrganizationClosing
): Promise<readonly EndedSigning[]> => {
  const open = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id, flow_name, record_id FROM ${evidenceTable(dialect, 'signature_requests')}
        WHERE ${sql.identifier(ORGANIZATION_COLUMN)} = ${organizationId} AND status IN (${inList(OPEN_REQUEST_STATUSES)})
        ORDER BY created_at, id`
  )
  const nowMs = at.getTime()
  const ended = await inTurn(open, async (row) => {
    const [requestId, flowName] = [String(row['id']), String(row['flow_name'])]
    // The move takes the request's lock, so the event follows the last one written.
    const moved = await endRequestFromOn(tx, dialect, {
      ...{ requestId, from: OPEN_REQUEST_STATUSES, status: 'cancelled' },
      ...{ endedAtMs: nowMs, keepUntilMs: signings.evidenceKeptUntil(flowName) },
    })
    if (moved.length === 0) return []
    await appendChainEventOn(tx, dialect, {
      ...{ requestId, nowMs },
      body: { type: 'cancelled', at: at.toISOString(), data: { reason: signings.reason } },
    })
    return [{ flowName, recordId: String(row['record_id']) }]
  })
  return ended.flat()
}
