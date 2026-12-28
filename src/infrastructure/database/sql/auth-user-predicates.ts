/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared SQL predicates over the Better Auth `user` table.
 *
 * Two rules live here, and each is the kind that must live in exactly one
 * place: whom a person works with ({@link worksWithCaller}), and **an AI agent
 * is not a person.**
 *
 * `app.agents[]` entries are mirrored into `auth.user` with a synthetic
 * `{name}@agents.sovrium.local` address so they inherit RBAC exactly as a human
 * account does (`AgentPermissionsSchema`, `agent-user-sync.ts`). That is a good
 * design for authorization and a trap for every read that answers the question
 * "who are our users?". `AgentPermissionsSchema` already states the contract —
 * *"Agent users are excluded from user list by default"* — and Better Auth's own
 * `/api/auth/admin/list-users` honours it, but each
 * bespoke admin read that goes to the table directly has to opt in by hand. Two
 * of them did not, and listed the app's automation as staff.
 *
 * The email SUFFIX is the predicate rather than the `type = 'agent'` column
 * because only the PostgreSQL agent sync writes that column (both dialects
 * carry it, but SQLite rows never have it set) — the suffix is the only
 * discriminator true on both engines.
 */

import { eq, inArray, sql, type SQL } from 'drizzle-orm'
import { GUEST_ADDRESS_DOMAIN } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { authMembersTable, authUsersTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { notEndsWithInsensitive, type LikeOperand } from './dialect-sql-helpers'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** Accounts mirrored from `app.agents[]` carry this email suffix. */
const AGENT_EMAIL_SUFFIX = '@agents.sovrium.local'

/**
 * `WHERE` fragment excluding agent-mirrored accounts from a people-oriented
 * read. Pass the query's `email` column.
 *
 * The suffix is handed over as raw text rather than as a pre-built `%…` pattern:
 * {@link notEndsWithInsensitive} owns both the wildcard and the metacharacter
 * escaping. Today's constant contains no `%` or `_`, so the escaping is a no-op
 * on it — the point is that adding one later cannot silently turn this exclusion
 * into a wildcard that stops excluding.
 */
export const notAnAgentAccount = (emailColumn: LikeOperand): SQL =>
  notEndsWithInsensitive(emailColumn, AGENT_EMAIL_SUFFIX)

/**
 * The address column as a search reads it: `NULL` for the engine's placeholder
 * in the address column of an account without one (a guest's, one made by
 * phone), the stored address otherwise. A search over it never matches the
 * placeholder, so such an account is found by its name only, on both dialects
 * (`CASE` and `LIKE` are portable; the pattern is a bound parameter). The
 * domain is fixed and holds no `%` or `_`.
 */
export const searchableAddress = (emailColumn: LikeOperand): SQL =>
  sql`CASE WHEN lower(${emailColumn}) LIKE ${`%@${GUEST_ADDRESS_DOMAIN}`} THEN NULL ELSE ${emailColumn} END`

/** The accounts that belong to the organisation `organizationId`, as a condition on the account's id. */
export const belongsTo = (db: PortableDb, organizationId: string): SQL => {
  const members = authMembersTable()
  return inArray(
    authUsersTable().id,
    db
      .select({ id: members.userId })
      .from(members)
      .where(eq(members.organizationId, organizationId))
  )
}

/**
 * The accounts a caller of `reach` is offered, as a condition on the account's
 * id: the people of the organisation she works in, every account where nothing
 * limits her (`undefined`, so the statement is the one it always was), and
 * `'nobody'` when she works in none. Staff who belong to no organisation are
 * not among the people of one.
 */
export const worksWithCaller = (
  db: PortableDb,
  reach: OrganizationReach
): SQL | 'nobody' | undefined => {
  if (reach.kind === 'none') return 'nobody'
  return reach.kind === 'one' ? belongsTo(db, reach.organizationId) : undefined
}
