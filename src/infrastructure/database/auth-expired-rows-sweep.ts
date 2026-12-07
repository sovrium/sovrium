/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sweepTombstones } from '@/infrastructure/auth/better-auth/api-key-tombstones'
import { sweepPhoneCodes } from '@/infrastructure/database/phone-code-sweep'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { logInfo } from '@/infrastructure/logging/logger'
import type { DatabaseService, Dialect } from './drizzle/layer'

/**
 * The sweep of expired sign-in rows: `auth.device_code` (a device sign-in
 * waiting for its user code) and `auth.verification` (a passkey challenge,
 * an emailed code, a link token, a pending sign-in step). Both are written by
 * requests that need no session, and Better Auth deletes such a row only when
 * the same code is presented again, so one never claimed would stay for ever.
 * The routes that write them anonymously are budgeted per client address
 * (`auth-route-utils.ts`); this removes what they leave behind.
 *
 * A row is due once its `expires_at` has passed: no flow accepts it any more,
 * so deleting it changes no answer. The trace a dead API key leaves is swept
 * here too, 30 days after its key stopped working (`api-key-tombstones.ts`). The one exception is an invitation
 * (`invitation:` rows): expired, it still answers its link with 410 and is
 * listed as expired, so it stays until it is resent, revoked or accepted. The
 * library's own sweep on token lookup is off for the same reason (`auth.ts`). Daily (`register-auth-expired-rows-sweep.ts`),
 * and on demand through the internal trigger route.
 *
 * It also deletes the OAuth clients a metadata document named and nobody
 * connected: stored by an anonymous sign-in attempt that went no further
 * (see {@link abandonedMetadataClientsDelete}), and, a day after they
 * registered, the clients registered without a session that nobody connected
 * (see {@link abandonedRegisteredClientsDelete}).
 */

/** A table swept, by its bare Better Auth name. */
type SweptTable = 'device_code' | 'verification'

/** Rows deleted per table by one sweep. */
export interface ExpiredAuthRowsSwept {
  readonly deviceCodes: number
  readonly verifications: number
  readonly metadataDocumentClients: number
  readonly registeredClients: number
}

/** How long a metadata-document client may wait for its first connection: one hour. */
export const ABANDONED_METADATA_CLIENT_AGE_MS = 60 * 60 * 1000

/** How long a client registered without a session may wait for its first connection: a day. */
export const ABANDONED_REGISTERED_CLIENT_AGE_MS = 24 * 60 * 60 * 1000

/** The `client_discovery_id` the metadata-document plugin stores on the clients it creates. */
const METADATA_DOCUMENT_DISCOVERY_ID = 'cimd'

/**
 * The delete of the metadata-document clients nobody connected: stored (by a
 * sign-in attempt, before anyone signed in) before `cutoff`, with no consent
 * and no access or refresh token, live or not. A registered client is never
 * one (it has no discovery id), and a client anyone connected keeps a consent
 * or a token. The next attempt stores a deleted client again from its
 * document, so nothing is lost. Each probe reads its table's `client_id`
 * index; the client's resource links go with it (`ON DELETE CASCADE`).
 */
export const abandonedMetadataClientsDelete = (dialect: Dialect, cutoff: Readonly<Date>): SQL =>
  unconnectedClientsDelete(
    dialect,
    sql`client_discovery_id = ${METADATA_DOCUMENT_DISCOVERY_ID}`,
    cutoff
  )

/**
 * The delete of the clients registered without a session (marked
 * `registered_anonymously` by `oauth-anonymous-registration.ts`) that nobody
 * connected: stored before `cutoff`, with no consent and no token. Only a
 * marked row is ever a candidate: an unmarked one (an administrator's, an
 * automation's, the resource server's own, one older than the mark) never is.
 * A deleted client that comes back registers again.
 */
export const abandonedRegisteredClientsDelete = (dialect: Dialect, cutoff: Readonly<Date>): SQL =>
  unconnectedClientsDelete(
    dialect,
    sql`registered_anonymously = ${dialect.kind === 'sqlite' ? 1 : true}`,
    cutoff
  )

/** The delete of the clients `which` selects, stored before `cutoff`, that hold no consent or token. */
const unconnectedClientsDelete = (dialect: Dialect, which: SQL, cutoff: Readonly<Date>): SQL => {
  const bound = dialect.kind === 'sqlite' ? cutoff.getTime() : cutoff.toISOString()
  const unused = (table: string): SQL =>
    sql`NOT EXISTS (SELECT 1 FROM ${dialect.sql.authTableRef(table)} held WHERE held.client_id = ${dialect.sql.authTableRef('oauth_client')}.client_id)`
  return sql`DELETE FROM ${dialect.sql.authTableRef('oauth_client')} WHERE ${which} AND created_at < ${bound} AND ${unused('oauth_consent')} AND ${unused('oauth_access_token')} AND ${unused('oauth_refresh_token')} RETURNING id`
}

/** Run one client delete in a READ WRITE transaction; answers how many went. */
const sweepClients = async (database: DatabaseService, statement: SQL): Promise<number> =>
  (
    await inReadWriteTransaction(database, (tx) =>
      executeRawOn(database.dialect.kind, tx, statement)
    )
  ).length

/**
 * The delete of `table`'s rows expired before `cutoff`, returning their ids so
 * the sweep can count them. The cutoff is bound in the column's own storage:
 * an instant on PostgreSQL (`timestamptz`), milliseconds since the epoch on
 * SQLite (an INTEGER column).
 */
export const expiredRowsDelete = (
  dialect: Dialect,
  table: SweptTable,
  cutoff: Readonly<Date>
): SQL => {
  const bound = dialect.kind === 'sqlite' ? cutoff.getTime() : cutoff.toISOString()
  // An expired invitation is kept: listed as expired, its link answering 410,
  // until it is resent, revoked or accepted.
  const kept = table === 'verification' ? sql` AND identifier NOT LIKE ${'invitation:%'}` : sql``
  return sql`DELETE FROM ${dialect.sql.authTableRef(table)} WHERE expires_at < ${bound}${kept} RETURNING id`
}

/** Delete one table's expired rows in a READ WRITE transaction; answers how many went. */
const sweepTable = async (
  database: DatabaseService,
  table: SweptTable,
  cutoff: Readonly<Date>
): Promise<number> =>
  (
    await inReadWriteTransaction(database, (tx) =>
      executeRawOn(database.dialect.kind, tx, expiredRowsDelete(database.dialect, table, cutoff))
    )
  ).length

/**
 * Run the sweep once.
 *
 * @param database - the database the rows are deleted in.
 * @param now - the reference instant, injected so the sweep is testable.
 * @returns the rows deleted from each table.
 */
export async function purgeExpiredAuthRows(
  database: DatabaseService,
  now: Readonly<Date> = new Date()
): Promise<ExpiredAuthRowsSwept> {
  const deviceCodes = await sweepTable(database, 'device_code', now)
  const verifications = await sweepTable(database, 'verification', now)
  // The texted codes: hashes only, each gone a day after it was made at the latest.
  await sweepPhoneCodes(database, now.getTime())
  // The traces of dead API keys, each gone 30 days after its key stopped working.
  await sweepTombstones(database, now)
  const metadataDocumentClients = await sweepClients(
    database,
    abandonedMetadataClientsDelete(
      database.dialect,
      new Date(now.getTime() - ABANDONED_METADATA_CLIENT_AGE_MS)
    )
  )
  const registeredClients = await sweepClients(
    database,
    abandonedRegisteredClientsDelete(
      database.dialect,
      new Date(now.getTime() - ABANDONED_REGISTERED_CLIENT_AGE_MS)
    )
  )
  logInfo(
    `[auth-expired-rows] Deleted ${String(deviceCodes)} device code(s), ${String(verifications)} verification row(s) expired before ${now.toISOString()}, ${String(metadataDocumentClients)} metadata-document client(s) and ${String(registeredClients)} anonymously registered client(s) nobody connected`
  )
  return { deviceCodes, verifications, metadataDocumentClients, registeredClients }
}
