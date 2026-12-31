/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// SQLite schema barrel — sqlite-core mirror of `schema.ts`.
//
// Re-exports the parallel `schema-sqlite/` tree plus the Better Auth sqlite
// auth tables/relations, each under the identifier the pg-core barrel gives it.
//
// drizzle-kit reads it to generate the SQLite migrations (`drizzle.config.ts`).

import type {
  accounts,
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
} from './schema-sqlite/auth-tables'

// Better Auth schema (sqlite-core mirror)
export * from './schema-sqlite/auth-tables'
export * from './schema-sqlite/auth-api-key-tables'
export * from './schema-sqlite/auth-oauth-resource-tables'
export * from './schema-sqlite/auth-passkey-tables'
export * from './schema-sqlite/auth-device-tables'
export * from './schema-sqlite/auth-phone-tables'
export * from './schema-sqlite/auth-wallet-tables'

// System / application tables (sqlite-core mirrors)
export * from './schema-sqlite/access-requests'
export * from './schema-sqlite/invite-links'
export * from './schema-sqlite/account-baselines'
export * from './schema-sqlite/activity-log'
export * from './schema-sqlite/admin-digest'
export * from './schema-sqlite/admin-search'
export * from './schema-sqlite/audit-log'
export * from './schema-sqlite/boot-ledger'
export * from './schema-sqlite/bootstrap-tokens'
export * from './schema-sqlite/browser-session'
export * from './schema-sqlite/config-applies'
export * from './schema-sqlite/ai'
export * from './schema-sqlite/ai-facts'
export * from './schema-sqlite/ai-tool-call-records'
export * from './schema-sqlite/ai-member-usage'
export * from './schema-sqlite/ai-agent-daily-usage'
export * from './schema-sqlite/analytics-events'
export * from './schema-sqlite/automation'
export * from './schema-sqlite/automation-run-refs'
export * from './schema-sqlite/automation-approval-requests'
export * from './schema-sqlite/automation-run-writes'
export * from './schema-sqlite/automation-digest'
export * from './schema-sqlite/automation-state'
export * from './schema-sqlite/automation-cron-ticks'
export * from './schema-sqlite/automation-folder-files'
export * from './schema-sqlite/automation-unkept-runs'
export * from './schema-sqlite/calendar-feed-tokens'
export * from './schema-sqlite/booking-links'
export * from './schema-sqlite/record-shares'
export * from './schema-sqlite/sample-records'
export * from './schema-sqlite/connection'
export * from './schema-sqlite/design-system-shares'
export * from './schema-sqlite/email-deliverability'
export * from './schema-sqlite/identity-stamp'
export * from './schema-sqlite/inbound-emails'
export * from './schema-sqlite/favorites'
export * from './schema-sqlite/form-clocks'
export * from './schema-sqlite/form-openings'
export * from './schema-sqlite/form-submissions'
export * from './schema-sqlite/links'
export * from './schema-sqlite/migration-audit'
export * from './schema-sqlite/notifications'
export * from './schema-sqlite/organization-closures'
export * from './schema-sqlite/read-state'
export * from './schema-sqlite/record-comments'
export * from './schema-sqlite/record-translations'
export * from './schema-sqlite/search'
export * from './schema-sqlite/signatures'
export * from './schema-sqlite/storage'
export * from './schema-sqlite/template-runs'
export * from './schema-sqlite/user-access'
export * from './schema-sqlite/user-presence'
export * from './schema-sqlite/view-state'
export * from './schema-sqlite/webhook'

// Better Auth inferred types (kept alongside the public surface, mirroring
// the pg-core `auth/better-auth/schema.ts` re-export)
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
