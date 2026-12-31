/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq } from 'drizzle-orm'
import {
  deviceCodes as deviceCodesPg,
  invitations as invitationsPg,
  oauthAccessTokens as accessTokensPg,
  oauthConsents as consentsPg,
  oauthRefreshTokens as refreshTokensPg,
} from '@/infrastructure/auth/better-auth/schema'
import {
  authApiKeysTable,
  authSessionsTable,
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { calendarFeedTokens as feedTokensPg } from '@/infrastructure/database/drizzle/schema/calendar-feed-tokens'
import { deviceCodes as deviceCodesSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/auth-device-tables'
import {
  invitations as invitationsSqlite,
  oauthAccessTokens as accessTokensSqlite,
  oauthConsents as consentsSqlite,
  oauthRefreshTokens as refreshTokensSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/auth-tables'
import { calendarFeedTokens as feedTokensSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/calendar-feed-tokens'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

type Tx = Readonly<PortableTx>

/** The API keys working in it, and the sign-ins of a program waiting for one. */
const endKeys = async (tx: Tx, organizationId: string): Promise<void> => {
  const keys = authApiKeysTable()
  await tx.delete(keys).where(eq(keys.organizationId, organizationId))
  const codes = resolveDialectSchema(deviceCodesPg, deviceCodesSqlite)
  await tx.delete(codes).where(eq(codes.organizationId, organizationId))
}

/** The clients connected to it: the consents, then the tokens they bought. */
const endConnections = async (tx: Tx, organizationId: string): Promise<void> => {
  const consents = resolveDialectSchema(consentsPg, consentsSqlite)
  await tx.delete(consents).where(eq(consents.referenceId, organizationId))
  // The access tokens first: each names the refresh token it came from.
  const accessTokens = resolveDialectSchema(accessTokensPg, accessTokensSqlite)
  await tx.delete(accessTokens).where(eq(accessTokens.referenceId, organizationId))
  const refreshTokens = resolveDialectSchema(refreshTokensPg, refreshTokensSqlite)
  await tx.delete(refreshTokens).where(eq(refreshTokens.referenceId, organizationId))
}

/**
 * Each session working in it works in none from now on, until its person
 * chooses another: a page still open on it could otherwise file her next
 * record with a customer she did not choose. No account is returned to it at
 * its next sign-in.
 */
const leaveSessionsNowhere = async (tx: Tx, organizationId: string): Promise<void> => {
  const sessions = authSessionsTable()
  await tx
    .update(sessions)
    .set({ activeOrganizationId: null })
    .where(eq(sessions.activeOrganizationId, organizationId))
  const users = authUsersTable()
  await tx
    .update(users)
    .set({ lastOrganizationId: null })
    .where(eq(users.lastOrganizationId, organizationId))
}

/**
 * End everything that gave access to one organisation, in the caller's
 * transaction: what is deleted here answers from the next request on as if it
 * had never been made. The memberships stay; whoever writes the closing state
 * beside this has already emptied them of any reach.
 */
export const endAccessTo = async (tx: Tx, organizationId: string): Promise<void> => {
  await endKeys(tx, organizationId)
  await endConnections(tx, organizationId)
  const feeds = resolveDialectSchema(feedTokensPg, feedTokensSqlite)
  await tx.delete(feeds).where(eq(feeds.organizationId, organizationId))
  const invitations = resolveDialectSchema(invitationsPg, invitationsSqlite)
  await tx
    .delete(invitations)
    .where(and(eq(invitations.organizationId, organizationId), eq(invitations.status, 'pending')))
  await leaveSessionsNowhere(tx, organizationId)
}
