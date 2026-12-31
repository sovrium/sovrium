/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  OAuthClientStandingError,
  OAuthClientStandingRepository,
} from '@/application/ports/repositories/auth/oauth-client-standing-repository'
import {
  layerOverDatabase,
  type Dialect,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'

/** Wrap a DB promise, adapting failures to `OAuthClientStandingError`. */
const wrap = makeDbWrap((cause) => new OAuthClientStandingError({ cause }))

/** The `client_discovery_id` the metadata-document plugin stores on the clients it creates. */
const METADATA_DOCUMENT_DISCOVERY_ID = 'cimd'

/**
 * The one statement that tells whether `clientId` is a connected
 * metadata-document client. Every probe is an equality on an indexed
 * `client_id` (the client's unique key, then each grant table's index), and
 * `EXISTS` stops at the first row, so its cost does not grow with the number
 * of people who connected the client. The instant is bound in each column's
 * own storage: `timestamptz` on PostgreSQL, milliseconds on SQLite.
 */
export const connectedMetadataClientQuery = (
  dialect: Dialect,
  clientId: string,
  now: Readonly<Date>
): SQL => {
  const at = dialect.sql.bindInstantIso(now)
  const live = (table: string): SQL =>
    sql`EXISTS (SELECT 1 FROM ${dialect.sql.authTableRef(table)} WHERE client_id = ${clientId} AND revoked IS NULL AND expires_at > ${at})`
  return sql`SELECT 1 AS connected FROM ${dialect.sql.authTableRef('oauth_client')} WHERE client_id = ${clientId} AND client_discovery_id = ${METADATA_DOCUMENT_DISCOVERY_ID} AND (EXISTS (SELECT 1 FROM ${dialect.sql.authTableRef('oauth_consent')} WHERE client_id = ${clientId}) OR ${live('oauth_access_token')} OR ${live('oauth_refresh_token')}) LIMIT 1`
}

const members: MembersOverDatabase<typeof OAuthClientStandingRepository> = {
  isConnectedMetadataClient: (db, dialect) => (clientId, now) =>
    wrap(
      async () =>
        (await executeRawOn(dialect.kind, db, connectedMetadataClientQuery(dialect, clientId, now)))
          .length > 0
    ),
}

/**
 * Drizzle implementation of the OAuth client standing read, on both engines
 * (`auth.<table>` on PostgreSQL, `auth_<table>` on SQLite).
 */
export const OAuthClientStandingRepositoryLive = layerOverDatabase(
  OAuthClientStandingRepository,
  members
)
