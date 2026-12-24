/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The delivery engine's side of the webhook outbox (`webhook-outbox-queries.ts`
 * writes the rows): a delivery is claimed with a lease by a compare-and-set,
 * its lease held while it is retried in-process, then settled or parked.
 */

import { sql, type SQL } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { instant, outbox } from './webhook-outbox-queries'
import { toOutboxRow, type OutboxRow } from './webhook-outbox-rows'
import type { DatabaseService, Dialect } from '@/infrastructure/database/drizzle/layer'

export type { OutboxRow } from './webhook-outbox-rows'

/**
 * The claim guard: still pending, due, and nobody holds a live lease on it. A fresh delivery
 * is due at once (`next_attempt_at` is its write's instant); a parked one once its backoff ran out.
 */
export const claimable = (dialect: Dialect, now: number): SQL =>
  sql`status = 'pending' AND next_attempt_at <= ${instant(dialect, now)}
      AND (locked_until IS NULL OR locked_until < ${instant(dialect, now)})`

/** A delivery about to be claimed: enough to know whose in-flight bound it waits on. */
export interface OutboxCandidate {
  readonly id: string
  readonly tableName: string
  readonly webhookName: string
}

export const toCandidate = (row: Readonly<Record<string, unknown>>): OutboxCandidate => ({
  id: String(row['id']),
  tableName: String(row['table_name']),
  webhookName: String(row['webhook_name']),
})

/**
 * The named deliveries that can be claimed now. Nothing is claimed here: a
 * delivery is claimed only once its webhook's in-flight bound admits it
 * ({@link claimDelivery}), so a lease never runs out while it waits its turn.
 */
export const listClaimableDeliveries = async (
  { client, dialect }: DatabaseService,
  ids: readonly string[]
): Promise<readonly OutboxCandidate[]> => {
  if (ids.length === 0) return []
  const idList = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `
  )
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT id, table_name, webhook_name FROM ${outbox(dialect)}
         WHERE id IN (${idList}) AND ${claimable(dialect, Date.now())}`
  )
  return rows.map(toCandidate)
}

/**
 * Claim one delivery for `leaseMs`: a compare-and-set, so it resolves to the
 * row only for the one caller that took it — `undefined` when another process
 * holds it, it settled, or it is parked until later.
 */
export const claimDelivery = async (
  { client, dialect }: DatabaseService,
  id: string,
  leaseMs: number
): Promise<OutboxRow | undefined> => {
  const now = Date.now()
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`UPDATE ${outbox(dialect)} SET locked_until = ${instant(dialect, now + leaseMs)}
         WHERE id = ${id} AND ${claimable(dialect, now)}
         RETURNING id, table_name, webhook_name, event, record_id, payload, attempt_count`
  )
  const row = rows[0]
  return row === undefined ? undefined : toOutboxRow(row)
}

/** Hold the lease on a delivery that is about to be retried in-process. */
export const extendLease = async (
  { client, dialect }: DatabaseService,
  id: string,
  untilMs: number
): Promise<void> => {
  await executeRawOn(
    dialect.kind,
    client,
    sql`UPDATE ${outbox(dialect)} SET locked_until = ${instant(dialect, untilMs)} WHERE id = ${id}`
  )
}

/** The outcome of the last attempt, kept on the row. */
export interface AttemptRecord {
  readonly attemptCount: number
  readonly httpStatus: number | undefined
  readonly error: string | undefined
}

/** Settle a delivery as `delivered` or `dead` (SQL NULL is the JS `null`; `undefined` binds nothing). */
export const settleDelivery = async (
  { client, dialect }: DatabaseService,
  id: string,
  status: 'delivered' | 'dead',
  attempt: AttemptRecord
): Promise<void> => {
  const now = Date.now()
  await executeRawOn(
    dialect.kind,
    client,
    sql`UPDATE ${outbox(dialect)}
           SET status = ${status}, attempt_count = ${attempt.attemptCount},
               last_http_status = ${attempt.httpStatus ?? null},
               last_error = ${attempt.error ?? null},
               settled_at = ${instant(dialect, now)}, locked_until = NULL
         WHERE id = ${id}`
  )
}

/** Park a delivery until `nextAttemptAtMs`, releasing its lease. */
export const parkDelivery = async (
  { client, dialect }: DatabaseService,
  id: string,
  nextAttemptAtMs: number,
  attempt: AttemptRecord
): Promise<void> => {
  await executeRawOn(
    dialect.kind,
    client,
    sql`UPDATE ${outbox(dialect)}
           SET attempt_count = ${attempt.attemptCount},
               last_http_status = ${attempt.httpStatus ?? null},
               last_error = ${attempt.error ?? null},
               next_attempt_at = ${instant(dialect, nextAttemptAtMs)}, locked_until = NULL
         WHERE id = ${id}`
  )
}
