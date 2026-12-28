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
 *
 * Each of those last three writes finds the row by its id alone and answers
 * whether it was still there. A row that changed is one this server or another
 * still owes: one taken over after its lease ran out is there, and is changed. A
 * row that is NOT there went with what it is about, in an erasure: the
 * delivery ends there, with no other attempt and no log. (The retention deletes
 * settled rows only, a week or more after, never one being attempted.)
 */

import { sql, type SQL } from 'drizzle-orm'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { organizationBeingErased } from '@/infrastructure/database/organizations/organization-hold'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { instant, outbox } from './webhook-outbox-queries'
import { toOutboxRow, type OutboxRow } from './webhook-outbox-rows'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { DatabaseService, Dialect } from '@/infrastructure/database/drizzle/layer'

export type { OutboxRow } from './webhook-outbox-rows'

/** The outbox, and whether its deliveries may be about an organisation, as the config says. */
export interface OutboxOwing {
  readonly dialect: Dialect
  readonly servesOrganizations?: boolean
}

/** The database whose outbox is delivered, read as {@link OutboxOwing}. */
export type OutboxDatabase = DatabaseService & OutboxOwing

/** What an app serving organisations adds to the guard of a delivery; nothing in any other. */
const stillOwed = ({ dialect, servesOrganizations }: OutboxOwing): SQL =>
  servesOrganizations === true
    ? sql` AND NOT ${organizationBeingErased(dialect, sql.identifier(ORGANIZATION_COLUMN))}`
    : sql``

/**
 * The claim guard: still pending, due, and nobody holds a live lease on it. A fresh delivery
 * is due at once (`next_attempt_at` is its write's instant); a parked one once its backoff ran out.
 * In an app serving organisations, one about a record of an organisation being erased is not:
 * the erasure deletes it.
 */
export const claimable = (on: OutboxOwing, now: number): SQL => {
  const { dialect } = on
  return sql`status = 'pending' AND next_attempt_at <= ${instant(dialect, now)}
      AND (locked_until IS NULL OR locked_until < ${instant(dialect, now)})${stillOwed(on)}`
}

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
  on: OutboxDatabase,
  ids: readonly string[]
): Promise<readonly OutboxCandidate[]> => {
  if (ids.length === 0) return []
  const { client, dialect } = on
  const idList = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `
  )
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT id, table_name, webhook_name FROM ${outbox(dialect)}
         WHERE id IN (${idList}) AND ${claimable(on, Date.now())}`
  )
  return rows.map(toCandidate)
}

/**
 * Claim one delivery for `leaseMs`: a compare-and-set, so it resolves to the
 * row only for the one caller that took it — `undefined` when another process
 * holds it, it settled, or it is parked until later.
 */
export const claimDelivery = async (
  on: OutboxDatabase,
  id: string,
  leaseMs: number
): Promise<OutboxRow | undefined> => {
  const { client, dialect } = on
  const now = Date.now()
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`UPDATE ${outbox(dialect)} SET locked_until = ${instant(dialect, now + leaseMs)}
         WHERE id = ${id} AND ${claimable(on, now)}
         RETURNING id, table_name, webhook_name, event, record_id, payload, attempt_count`
  )
  const row = rows[0]
  return row === undefined ? undefined : toOutboxRow(row)
}

/** Where an update runs: the shared client, or the transaction it is part of. */
export interface OutboxOn {
  readonly client: Readonly<PortableDb> | Readonly<PortableTx>
  readonly dialect: Dialect
}

/** Run an update that ends in a `RETURNING id`, and answer whether a row changed. */
const wasThere = async ({ client, dialect }: OutboxOn, update: SQL): Promise<boolean> =>
  (await executeRawOn(dialect.kind, client, update)).length > 0

/** Hold the lease on a delivery that is about to be retried in-process, while it is there and owed. */
export const extendLease = async (
  database: OutboxDatabase,
  id: string,
  untilMs: number
): Promise<boolean> => {
  const { dialect } = database
  return wasThere(
    database,
    sql`UPDATE ${outbox(dialect)} SET locked_until = ${instant(dialect, untilMs)} WHERE id = ${id}${stillOwed(database)} RETURNING id`
  )
}

/** The outcome of the last attempt, kept on the row. */
export interface AttemptRecord {
  readonly attemptCount: number
  readonly httpStatus: number | undefined
  readonly error: string | undefined
}

/**
 * Settle a delivery as `delivered` or `dead`, while it is there (SQL NULL is the JS
 * `null`; `undefined` binds nothing). A delivery that was attempted ends with its log
 * line, in one transaction (`webhook-delivery-settlement.ts`).
 */
export const settleDelivery = async (
  database: OutboxOn,
  id: string,
  status: 'delivered' | 'dead',
  attempt: AttemptRecord
): Promise<boolean> => {
  const { dialect } = database
  const now = Date.now()
  return wasThere(
    database,
    sql`UPDATE ${outbox(dialect)}
           SET status = ${status}, attempt_count = ${attempt.attemptCount},
               last_http_status = ${attempt.httpStatus ?? null},
               last_error = ${attempt.error ?? null},
               settled_at = ${instant(dialect, now)}, locked_until = NULL
         WHERE id = ${id} RETURNING id`
  )
}

/** Park a delivery until `nextAttemptAtMs`, releasing its lease, while it is there. */
export const parkDelivery = async (
  database: DatabaseService,
  id: string,
  nextAttemptAtMs: number,
  attempt: AttemptRecord
): Promise<boolean> => {
  const { dialect } = database
  return wasThere(
    database,
    sql`UPDATE ${outbox(dialect)}
           SET attempt_count = ${attempt.attemptCount},
               last_http_status = ${attempt.httpStatus ?? null},
               last_error = ${attempt.error ?? null},
               next_attempt_at = ${instant(dialect, nextAttemptAtMs)}, locked_until = NULL
         WHERE id = ${id} RETURNING id`
  )
}
