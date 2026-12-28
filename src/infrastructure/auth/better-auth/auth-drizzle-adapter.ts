/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { apiKeys as authApiKeysSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/auth-api-key-tables'
import * as authDeviceSqlite from '@/infrastructure/database/drizzle/schema-sqlite/auth-device-tables'
import * as authOauthResourceSqlite from '@/infrastructure/database/drizzle/schema-sqlite/auth-oauth-resource-tables'
import * as authPasskeySqlite from '@/infrastructure/database/drizzle/schema-sqlite/auth-passkey-tables'
import * as authSchemaSqlite from '@/infrastructure/database/drizzle/schema-sqlite/auth-tables'
import { walletAddresses as walletAddressesSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/auth-wallet-tables'
import { withDriverErrorMessages } from './adapter-errors'
import { withFollowedAddresses, type AuthStore } from './followed-address-adapter'
import { givingAccessToOpenOrganizations } from './open-organization-adapter'
import {
  users,
  sessions,
  accounts,
  verifications,
  twoFactors,
  apiKeys,
  organizations,
  members,
  invitations,
  teams,
  teamMembers,
  jwks,
  oauthClients,
  oauthAccessTokens,
  oauthRefreshTokens,
  oauthConsents,
  oauthResources,
  oauthClientResources,
  oauthClientAssertions,
  passkeys,
  deviceCodes,
  walletAddresses,
} from './schema'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * The Drizzle adapter Better Auth writes through: the auth tables of whichever
 * dialect this process runs on.
 */

/**
 * Schema mapping for Better Auth's drizzle adapter (PostgreSQL).
 *
 * IMPORTANT: The keys MUST be Better Auth's internal model names (user, account, session, etc.)
 * NOT the custom table names. The actual database table name is determined by the Drizzle
 * table definition (e.g., pgTable('_sovrium_auth_users', ...)).
 *
 * This is a critical fix for GitHub issue #5879 - using table names as keys causes
 * the adapter to return wrong records, breaking account linking.
 *
 * See: https://github.com/better-auth/better-auth/issues/5879
 */
const drizzleSchemaPg = {
  user: users,
  session: sessions,
  account: accounts,
  verification: verifications,
  twoFactor: twoFactors,
  // Model name is `apikey` (one word, no separator) — the plugin's own
  // `API_KEY_TABLE_NAME`. The PHYSICAL table is `auth.api_key`; the key here is
  // what the adapter resolves against (GitHub #5879).
  apikey: apiKeys,
  organization: organizations,
  member: members,
  invitation: invitations,
  team: teams,
  teamMember: teamMembers,
  jwks,
  oauthClient: oauthClients,
  oauthAccessToken: oauthAccessTokens,
  oauthRefreshToken: oauthRefreshTokens,
  oauthConsent: oauthConsents,
  oauthResource: oauthResources,
  oauthClientResource: oauthClientResources,
  oauthClientAssertion: oauthClientAssertions,
  passkey: passkeys,
  deviceCode: deviceCodes,
  walletAddress: walletAddresses,
}

/**
 * Schema mapping for Better Auth's drizzle adapter (SQLite).
 *
 * Exact mirror of `drizzleSchemaPg` — same Better Auth model-name keys — but
 * pointed at the sqlite-core auth tables (`auth_user`, `auth_session`, …) from
 * the parallel `schema-sqlite/` tree. SQLite has no schemas, so the
 * `pgSchema('auth')` namespace is a flat `auth_` table-name prefix instead;
 * `boolean` columns are `integer({ mode: 'boolean' })`. The model-name keys are
 * what the adapter resolves against (GitHub #5879), so they are identical.
 */
const drizzleSchemaSqlite = {
  user: authSchemaSqlite.users,
  session: authSchemaSqlite.sessions,
  account: authSchemaSqlite.accounts,
  verification: authSchemaSqlite.verifications,
  twoFactor: authSchemaSqlite.twoFactors,
  apikey: authApiKeysSqlite,
  organization: authSchemaSqlite.organizations,
  member: authSchemaSqlite.members,
  invitation: authSchemaSqlite.invitations,
  team: authSchemaSqlite.teams,
  teamMember: authSchemaSqlite.teamMembers,
  jwks: authSchemaSqlite.jwks,
  oauthClient: authSchemaSqlite.oauthClients,
  oauthAccessToken: authSchemaSqlite.oauthAccessTokens,
  oauthRefreshToken: authSchemaSqlite.oauthRefreshTokens,
  oauthConsent: authSchemaSqlite.oauthConsents,
  oauthResource: authOauthResourceSqlite.oauthResources,
  oauthClientResource: authOauthResourceSqlite.oauthClientResources,
  oauthClientAssertion: authOauthResourceSqlite.oauthClientAssertions,
  passkey: authPasskeySqlite.passkeys,
  deviceCode: authDeviceSqlite.deviceCodes,
  walletAddress: walletAddressesSqlite,
}

/**
 * Build the Better Auth Drizzle adapter for the active database dialect.
 *
 * The client and its dialect are the ones the composition handed in:
 *
 *  - PostgreSQL → `provider: 'pg'` + the pg-core auth `schema` map.
 *  - SQLite     → `provider: 'sqlite'` + the sqlite-core auth `schema` map.
 *
 * `usePlural` stays `false` for both: the schema
 * keys are Better Auth's singular model names and the physical table names live
 * in the Drizzle table definitions.
 *
 * `better-auth`'s `DrizzleAdapterConfig.schema` is typed as
 * `Record<string, any>`, so both the pg-core and sqlite-core table maps satisfy
 * it without a cast — the existing pg call relied on the same loose typing.
 */
const drizzleAdapterOver = ({ client, dialect }: AuthStore) =>
  withDriverErrorMessages(
    dialect.kind === 'postgres'
      ? drizzleAdapter(client, {
          provider: 'pg',
          usePlural: false,
          schema: drizzleSchemaPg,
        })
      : drizzleAdapter(client, {
          provider: 'sqlite',
          usePlural: false,
          schema: drizzleSchemaSqlite,
        })
  )

/** An account's change of address, followed where it is written. */
const adapterFollowingAddresses = (database: DatabaseService) =>
  withFollowedAddresses(drizzleAdapterOver, database)

/**
 * The adapter of the auth tables: a change of address is followed, and what gives access to a
 * customer organisation is written while that organisation is still open.
 */
export const buildAuthDatabaseAdapter = (database: DatabaseService) =>
  givingAccessToOpenOrganizations(adapterFollowingAddresses, database)

/**
 * Build Better Auth plugins array with custom table names
 *
 * Conditionally includes plugins when enabled in auth configuration.
 * If a plugin is not enabled, its endpoints will not be available (404).
 */
