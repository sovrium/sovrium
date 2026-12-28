/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a delivery of the outbox ends: its row settled and its one log line written,
 * in ONE transaction, and neither when the row is gone.
 *
 * An erasure deletes the row with what it was about. The settlement holds the row
 * from its update to its commit, so an erasure comes wholly before it (nothing is
 * written) or wholly after it (it finds the log and deletes it).
 */

import { logDelivery, type LogDeliveryInput } from './table-webhook-dispatch'
import { settleDelivery, type AttemptRecord } from './webhook-outbox-leases'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** The end of one delivery: its state, its last attempt, and the line its log keeps. */
export interface Settlement {
  readonly id: string
  readonly status: 'delivered' | 'dead'
  readonly attempt: AttemptRecord
  /** `undefined` when nothing was sent: no attempt, no log line. */
  readonly log: LogDeliveryInput | undefined
}

/**
 * Settle a delivery and log it; answers `false`, with nothing written, when its row
 * is gone. A log line the database refuses never leaves a delivery owed, or it would
 * be sent again for ever: the row is settled alone, and the refusal is thrown.
 */
export const settleAndLogDelivery = async (
  { client, dialect }: DatabaseService,
  { id, status, attempt, log }: Settlement
): Promise<boolean> => {
  try {
    return await client.transaction(async (tx) => {
      const isSettled = await settleDelivery({ client: tx, dialect }, id, status, attempt)
      if (isSettled && log !== undefined) await logDelivery({ client: tx, dialect }, log)
      return isSettled
    })
  } catch (cause) {
    await settleDelivery({ client, dialect }, id, status, attempt)

    throw cause
  }
}
