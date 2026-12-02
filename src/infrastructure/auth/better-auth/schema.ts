/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// Better Auth schema barrel.
//
// The actual table definitions live in sibling files to keep each module under
// the project-wide ESLint max-lines limit:
//   - `schema-tables.ts`                — pgSchema + table definitions (consumed by Drizzle)
//   - `schema-oauth-resource-tables.ts` — the Better Auth 1.7 OAuth resource tables
//
// All existing imports of `@/infrastructure/auth/better-auth/schema` keep
// working unchanged (tables and inferred types are re-exported).
//
// There is no relation graph. Drizzle's relational query builder was never used
// (zero `db.query.*` call sites), and drizzle v1 removed the `relations()`
// export that declared it — so the two former `*-relations.ts` modules were 26
// dead symbols, not a surface anyone could consume.

// Inferred types (kept here so they live alongside the public surface)
import type {
  accounts,
  apiKeys,
  invitations,
  jwks,
  members,
  oauthAccessTokens,
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
  organizations,
  sessions,
  teamMembers,
  teams,
  twoFactors,
  users,
  verifications,
} from './schema-tables'

export * from './schema-tables'
export * from './schema-oauth-resource-tables'
export * from './schema-passkey-tables'
export * from './schema-device-tables'
export * from './schema-phone-tables'
export * from './schema-wallet-tables'
export * from './schema-api-key-tombstone-tables'

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
export type Session = typeof sessions.$inferSelect
export type Account = typeof accounts.$inferSelect
export type Verification = typeof verifications.$inferSelect
export type TwoFactor = typeof twoFactors.$inferSelect
export type NewTwoFactor = typeof twoFactors.$inferInsert
export type Organization = typeof organizations.$inferSelect
export type NewOrganization = typeof organizations.$inferInsert
export type Member = typeof members.$inferSelect
export type NewMember = typeof members.$inferInsert
export type Invitation = typeof invitations.$inferSelect
export type Team = typeof teams.$inferSelect
export type TeamMember = typeof teamMembers.$inferSelect
export type Jwks = typeof jwks.$inferSelect
export type NewJwks = typeof jwks.$inferInsert
export type OAuthClient = typeof oauthClients.$inferSelect
export type NewOAuthClient = typeof oauthClients.$inferInsert
export type OAuthAccessToken = typeof oauthAccessTokens.$inferSelect
export type NewOAuthAccessToken = typeof oauthAccessTokens.$inferInsert
export type OAuthRefreshToken = typeof oauthRefreshTokens.$inferSelect
export type NewOAuthRefreshToken = typeof oauthRefreshTokens.$inferInsert
export type OAuthConsent = typeof oauthConsents.$inferSelect
export type NewOAuthConsent = typeof oauthConsents.$inferInsert
export type ApiKey = typeof apiKeys.$inferSelect
export type NewApiKey = typeof apiKeys.$inferInsert
