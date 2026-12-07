/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq } from 'drizzle-orm'
import {
  authOauthClientResourcesTable,
  authOauthClientsTable,
  authOauthResourcesTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  hashOAuthClientSecret,
  mcpProtectedResource,
  mcpResourceServerCredentials,
} from './mcp-resource-identity'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Seeding for the MCP protected resource — the half of this concern that holds
 * a live database client.
 *
 * The PURE half (origin, resource identifier, issuer, the derived client
 * credentials, the secret hasher) moved to `./mcp-resource-identity` in W5b of
 * the layout programme. Read that file for why the two halves exist at all;
 * what belongs here is only the statement that this one writes rows, which is
 * what keeps it out of every request-path module's import graph.
 */

/**
 * Idempotently seed the resource server's confidential client and link it to
 * the MCP protected resource.
 *
 * The link row is not decoration: `isIntrospectionAuthorized` lets a client
 * introspect a token it did not issue **only** when that client is linked to
 * one of the token's audience resources. Without the link every introspection
 * answers `active: false` and MCP rejects every valid bearer.
 *
 * The link references the resource's own row, which the OAuth provider seeds
 * when an auth instance initialises. Nothing orders that before this boot step,
 * so on a new database the link could be written first and refused by its
 * foreign key, leaving every token refused until the next restart. The row is
 * therefore seeded here too, from the entry the provider is configured with,
 * and left alone when it already exists.
 *
 * Best-effort by construction — it is called from the startup seeders, and a
 * failure here must not stop a server whose MCP endpoint may never be used.
 */
export const seedMcpResourceServerClient = async (options: {
  readonly hasAuth: boolean
  readonly mcpEnabled: boolean
  /** The client the boot's `Database` service carries. */
  readonly client: PortableDb
}): Promise<void> => {
  if (!options.hasAuth || !options.mcpEnabled) return
  const db = options.client

  const { clientId, clientSecret } = mcpResourceServerCredentials()
  const resource = mcpProtectedResource().identifier
  const hashedSecret = await hashOAuthClientSecret(clientSecret)
  const clients = authOauthClientsTable()
  const links = authOauthClientResourcesTable()

  const existing = await db
    .select({ id: clients.id })
    .from(clients)
    .where(eq(clients.clientId, clientId))
    .limit(1)

  if (existing[0] === undefined) {
    await db.insert(clients).values({
      id: clientId,
      clientId,
      clientSecret: hashedSecret,
      name: 'Sovrium MCP resource server',
      redirectUris: [],
      type: 'web',
      disabled: false,
      public: false,
      // The resource server presents its credentials in the request body, which
      // is what upstream's `remoteVerify` sends. Left unset the provider assumes
      // `client_secret_basic` and refuses the pair with `invalid_client`.
      tokenEndpointAuthMethod: 'client_secret_post',
    } as typeof clients.$inferInsert)
  } else {
    // The secret is derived from the root secret, so it changes if the root
    // secret is regenerated. Re-stamping keeps the seeded row usable instead of
    // silently 401-ing every introspection after a key rotation.
    await db
      .update(clients)
      .set({ clientSecret: hashedSecret, disabled: false })
      .where(eq(clients.clientId, clientId))
  }

  await seedProtectedResourceRow(db)

  const linked = await db
    .select({ id: links.id })
    .from(links)
    .where(and(eq(links.clientId, clientId), eq(links.resourceId, resource)))
    .limit(1)

  if (linked[0] === undefined) {
    await db.insert(links).values({
      id: `${clientId}::${resource}`,
      clientId,
      resourceId: resource,
      createdAt: new Date(),
    } as typeof links.$inferInsert)
  }
}

/**
 * Insert the MCP protected resource's row unless it exists, with the values the
 * OAuth provider's own seed writes for the same entry. The provider seeds in
 * `insertOnly` mode, so it leaves a row it finds alone, and an insert that
 * races it loses quietly on the unique `identifier`.
 */
const seedProtectedResourceRow = async (db: PortableDb): Promise<void> => {
  const { identifier, name, accessTokenTtl } = mcpProtectedResource()
  const now = new Date()
  await db
    .insert(authOauthResourcesTable())
    .values({
      id: `sovrium-mcp-resource::${identifier}`,
      identifier,
      name,
      accessTokenTtl,
      refreshTokenTtl: null,
      signingAlgorithm: null,
      signingKeyId: null,
      allowedScopes: null,
      customClaims: null,
      dpopBoundAccessTokensRequired: false,
      disabled: false,
      policyVersion: 1,
      metadata: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
}
