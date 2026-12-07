/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eq } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  OAuthServerDatabaseError,
  OAuthServerRepository,
  type OAuthClientRecord,
} from '@/application/ports/repositories/auth/oauth-server-repository'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { authOauthClientsTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

/** Wrap a DB promise, adapting failures to `OAuthServerDatabaseError`. */
const wrap = makeDbWrap((cause) => new OAuthServerDatabaseError({ cause }))

/**
 * Read a list column of the OAuth tables (`redirect_uris`, `scopes`, …) as a
 * string array, on either engine.
 *
 * On PostgreSQL the column is `text[]` and arrives as an array. On SQLite the
 * sign-in library writes the list as JSON text into a column itself declared
 * JSON, so the stored value is encoded twice and the driver's one decode hands
 * back a STRING holding the JSON array. The library decodes twice and works;
 * Sovrium's own readers come here, which decodes that string once more. The
 * write format is left as the library's: rows written by released versions and
 * rows written from now on have the same shape, and none needs migrating.
 *
 * The database constrains neither the shape nor the element types, so anything
 * could be in there. A string that is not JSON, or JSON that is not an array,
 * reads as an empty list, never a throw. Every non-string element is DROPPED
 * rather than coerced: the consent screen's entire security property is that
 * the address it shows is one the client really registered, and
 * `String(someObject)` produces `"[object Object]"`, which is an address-shaped
 * lie.
 */
export const decodeOAuthList = (value: unknown): ReadonlyArray<string> => {
  const list = typeof value === 'string' ? parseJsonText(value) : value
  return Array.isArray(list)
    ? list.filter((entry): entry is string => typeof entry === 'string')
    : []
}

/** Project a raw client row onto the port's record shape, dropping the secret. */
const decodeClient = (row: Readonly<Record<string, unknown>>): OAuthClientRecord => ({
  clientId: String(row['clientId']),
  name: typeof row['name'] === 'string' ? row['name'] : undefined,
  disabled: row['disabled'] === true,
  redirectUris: decodeOAuthList(row['redirectUris']),
  softwareStatement:
    typeof row['softwareStatement'] === 'string' ? row['softwareStatement'] : undefined,
  clientDiscoveryId:
    typeof row['clientDiscoveryId'] === 'string' ? row['clientDiscoveryId'] : undefined,
})

/**
 * Drizzle implementation of the OAuth provider read port.
 *
 * The client table is resolved per dialect (`authOauthClientsTable()`), so a
 * query targets `auth.oauth_client` on
 * PostgreSQL and the flat `auth_oauth_client` on SQLite. SQLite is Sovrium's
 * zero-config default; a repository pinned to either dialect fails on the
 * other, which is a failure this project has already shipped once.
 */
export const OAuthServerRepositoryLive = Layer.effect(
  OAuthServerRepository,
  Effect.map(Database, ({ client: db }) =>
    OAuthServerRepository.of({
      findClientByClientId: (clientId: string) =>
        wrap(async () => {
          const clients = authOauthClientsTable()
          const rows = await db
            .select()
            .from(clients)
            .where(eq(clients.clientId, clientId))
            .limit(1)
          const row = rows[0]
          return row === undefined ? undefined : decodeClient(row)
        }),
    })
  )
)
