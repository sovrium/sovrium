/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a signing request ends, whoever ends it: a last signature, a decline, a
 * cancel, the sweep, or the closing of the organisation it belongs to. It
 * moves the request alone; the status its record shows is written elsewhere.
 */

import { sql } from 'drizzle-orm'
import { evidenceInstant, evidenceTable } from './signature-evidence-queries'
import { executeRawOn, type RawSqlRunner } from './sql/dialect-execute'
import { inList } from './sql/statement-slices'
import type { Dialect } from './drizzle/layer'

/** The statuses of a request still taking signatures, declines, a cancel or an expiry. */
export const OPEN_REQUEST_STATUSES: readonly string[] = ['pending', 'signing']

/**
 * End a request that stands in one of `from`: its status, `completed_at` for a
 * completed one, the level its seal reached, and the date its evidence may
 * go. The rows it changed.
 */
export const endRequestFromOn = (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  input: {
    readonly requestId: string
    readonly from: readonly string[]
    readonly status: 'completed' | 'declined' | 'cancelled' | 'expired'
    readonly endedAtMs: number
    readonly keepUntilMs: number
    /** The level a completion's seal reached; the column is left as it stands when absent. */
    readonly sealLevel?: 'none' | 'b-b' | 'b-t' | undefined
  }
) => {
  const ended = evidenceInstant(dialect, input.endedAtMs)
  const completedAt = input.status === 'completed' ? sql`${ended}` : sql`completed_at`
  const sealLevel = input.sealLevel === undefined ? sql`seal_level` : sql`${input.sealLevel}`
  return executeRawOn(
    dialect.kind,
    runner,
    sql`UPDATE ${evidenceTable(dialect, 'signature_requests')}
        SET status = ${input.status}, completed_at = ${completedAt}, seal_level = ${sealLevel},
            keep_until = ${evidenceInstant(dialect, input.keepUntilMs)}
        WHERE id = ${input.requestId} AND status IN (${inList(input.from)})
          AND keep_until IS NULL
        RETURNING id`
  )
}
