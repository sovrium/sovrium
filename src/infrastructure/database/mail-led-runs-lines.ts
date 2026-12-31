/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bare lines an account's erasure leaves in the ledger of received email:
 * each names a run to delete, and nobody. They are small where the runs are
 * large, so the erasure's transaction stays short however many runs her messages
 * led to. A line is dated before any retention, so the sweep of received email
 * reads it as an expired message, and a run that has one is not taken up again.
 */

import { and, eq, inArray, notExists } from 'drizzle-orm'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { inboundEmails as inboundPg } from '@/infrastructure/database/drizzle/schema/inbound-emails'
import { inboundEmails as inboundSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/inbound-emails'
import { chunksOf, inTurn } from './sql/statement-slices'
import type { PortableQueries } from './drizzle/portable-db'
import type { AnyColumn } from 'drizzle-orm'

const inbound = resolveDialectSchema(inboundPg, inboundSqlite)

/** The sender a line names: none, which no message has. */
const NOBODY = ''

const lineOf = (runId: string) => ({
  id: crypto.randomUUID(),
  automationName: '',
  source: 'relay',
  messageId: runId,
  threadId: runId,
  fromAddress: NOBODY,
  subject: '',
  sizeBytes: 0,
  receivedAt: new Date(0),
  status: 'started',
  runId,
})

/** Leave a line for each of `runIds`. */
export const leaveLines = async (
  tx: Readonly<PortableQueries>,
  runIds: readonly string[]
): Promise<void> => {
  await inTurn(chunksOf(runIds), (chunk) => tx.insert(inbound).values(chunk.map(lineOf)))
}

/** Remove the lines of `runIds`, once these runs are deleted. */
export const removeLines = async (
  db: Readonly<PortableQueries>,
  runIds: readonly string[]
): Promise<void> => {
  await inTurn(chunksOf(runIds), (chunk) =>
    db
      .delete(inbound)
      .where(and(eq(inbound.fromAddress, NOBODY), inArray(inbound.runId, [...chunk])))
  )
}

/** Whether the run of `runId`, a column of the statement it is put in, has no line. */
export const hasNoLine = (db: Readonly<PortableQueries>, runId: Readonly<AnyColumn>) =>
  notExists(
    db
      .select({ id: inbound.id })
      .from(inbound)
      .where(and(eq(inbound.runId, runId), eq(inbound.fromAddress, NOBODY)))
  )
