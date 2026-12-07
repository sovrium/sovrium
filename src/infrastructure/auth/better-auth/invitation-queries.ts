/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, inArray, like } from 'drizzle-orm'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import {
  authUsersTable,
  authVerificationsTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import type {
  InvitationTokenRow,
  PendingInvitationRow,
} from '@/application/ports/contracts/invitation-services'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Identifier prefix used for admin invitation verification rows.
 *
 * Sovrium reuses Better Auth's `auth.verification` table as a single
 * single-use token store. The `invitation:` prefix segregates these rows
 * from password-reset / email-verification rows so only the admin invitation
 * flow can consume them.
 */
export const INVITATION_IDENTIFIER_PREFIX = 'invitation:'

/**
 * Build the verification.identifier value for a stored invitation token.
 *
 * Storing the identifier (rather than the value) as the primary lookup key
 * means the per-user index `verification_identifier_idx` covers our reads.
 */
export const buildInvitationIdentifier = (token: string): string =>
  `${INVITATION_IDENTIFIER_PREFIX}${token}`

/**
 * What the `verification.value` column carries for an invitation row.
 *
 * Better Auth owns the `verification` TABLE but never reads OUR rows — they are
 * namespaced by the `invitation:` identifier prefix — so the column's payload is
 * Sovrium's to define. It began as the bare invitee user id, which is why the
 * two shapes below both have to be readable: rows written before the operator
 * list existed carry the bare id and must keep resolving rather than becoming
 * un-acceptable invitations on upgrade.
 *
 * The envelope exists because the pending-invitation list has to answer "who
 * sent this?", and the inviter was previously persisted NOWHERE — not on the
 * verification row (which has no spare column) and not on the invitee's user
 * record. Encoding it here keeps the whole invitation in ONE row and needs no
 * migration against a vendored auth table.
 *
 * `provisioned` records whether the invitation created the account (`true`) or
 * found it already there (`false`): only an account the invitation created is
 * the invitation's to erase. A row written before the fact was recorded has
 * none, and reads `undefined`, which is a third answer, not `false`.
 *
 * {@link encodeInvitationValue} and {@link decodeInvitationValue} are the only
 * two places that know this, so the storage choice stays swappable.
 */
export interface InvitationValueEnvelope {
  readonly userId: string
  readonly invitedBy?: string | undefined
  readonly provisioned?: boolean | undefined
}

/**
 * Encode the invitation payload for the `verification.value` column.
 *
 * Every row an invitation writes now records `provisioned`, so it is always
 * the envelope. The bare user id is still written for a payload with neither
 * an inviter nor the fact: a row restored as it was read from an older one.
 */
export const encodeInvitationValue = (envelope: InvitationValueEnvelope): string => {
  const { userId, invitedBy, provisioned } = envelope
  const inviter = invitedBy === undefined || invitedBy.length === 0 ? undefined : invitedBy
  if (inviter === undefined && provisioned === undefined) return userId
  return JSON.stringify({
    userId,
    ...(inviter !== undefined && { invitedBy: inviter }),
    ...(provisioned !== undefined && { provisioned }),
  } satisfies InvitationValueEnvelope)
}

/**
 * Decode a `verification.value` payload back into the invitation envelope.
 *
 * Falls back to treating the raw string as a bare user id whenever it is not
 * the JSON envelope — which covers rows written by an older build AND a value
 * that happens to be malformed. A user id that cannot be parsed is strictly
 * worse than one without an inviter: it would orphan a live invitation.
 */
export const decodeInvitationValue = (value: string): InvitationValueEnvelope => {
  if (!value.startsWith('{')) return { userId: value }
  const parsed: Partial<Record<keyof InvitationValueEnvelope, unknown>> | undefined =
    parseJsonRecord(value)
  if (parsed === undefined || typeof parsed.userId !== 'string' || parsed.userId.length === 0) {
    return { userId: value }
  }
  return {
    userId: parsed.userId,
    invitedBy: typeof parsed.invitedBy === 'string' ? parsed.invitedBy : undefined,
    // Anything but a boolean says nothing: never read as `false`.
    provisioned: typeof parsed.provisioned === 'boolean' ? parsed.provisioned : undefined,
  }
}

/**
 * Insert a new invitation token row into auth.verification.
 *
 * - identifier: `invitation:<token>` so we can find by token
 * - value:      the invited user's id, plus the inviter's id when known and
 *               whether the invitation created the account
 *               (see {@link InvitationValueEnvelope})
 */
export async function insertInvitationToken(
  db: PortableDb,
  params: {
    readonly id: string
    readonly token: string
    readonly userId: string
    readonly expiresAt: Date
    readonly invitedBy?: string | undefined
    readonly provisioned?: boolean | undefined
  }
): Promise<void> {
  const verifications = authVerificationsTable()
  await db.insert(verifications).values({
    id: params.id,
    identifier: buildInvitationIdentifier(params.token),
    value: encodeInvitationValue(params),
    expiresAt: params.expiresAt,
  })
}

/** The invitation row of a token, or `undefined` (never issued, consumed, or deleted). */
export async function findInvitationToken(
  db: PortableDb,
  token: string
): Promise<InvitationTokenRow | undefined> {
  const verifications = authVerificationsTable()
  const rows = await db
    .select({
      id: verifications.id,
      value: verifications.value,
      expiresAt: verifications.expiresAt,
      createdAt: verifications.createdAt,
    })
    .from(verifications)
    .where(eq(verifications.identifier, buildInvitationIdentifier(token)))
    .limit(1)

  const row = rows[0]
  if (!row) return undefined
  const { id, expiresAt, createdAt } = row
  return { id, token, ...decodeInvitationValue(row.value), expiresAt, createdAt }
}

/**
 * Push an invitation's expiry out to a new deadline.
 *
 * Used by resend: the same token is delivered again, so an invitation that was
 * about to lapse would otherwise arrive as a link that dies moments later.
 */
export async function refreshInvitationExpiry(
  db: PortableDb,
  id: string,
  expiresAt: Date
): Promise<void> {
  const verifications = authVerificationsTable()
  await db.update(verifications).set({ expiresAt }).where(eq(verifications.id, id))
}

/**
 * Delete an invitation token row by id (single-use enforcement), answering
 * whether THIS call removed it. Two acceptances racing on one token both reach
 * the delete; only the one that sees a removed row has consumed the invitation.
 */
export async function deleteInvitationToken(db: PortableDb, id: string): Promise<boolean> {
  const verifications = authVerificationsTable()
  const deleted = await db
    .delete(verifications)
    .where(eq(verifications.id, id))
    .returning({ id: verifications.id })
  return deleted.length > 0
}

/**
 * Every invitation row issued for a user, expired ones included, decoded.
 *
 * Matched in memory rather than with `eq(value, userId)`: `value` carries
 * either a bare user id or the JSON envelope (see `encodeInvitationValue`), so
 * an equality predicate would silently skip every enveloped row. The scan is
 * bounded to the invitation rows by the identifier prefix, which the
 * `verification_identifier_idx` index covers.
 */
const invitationsFor = async (
  db: PortableDb,
  userId: string
): Promise<readonly { readonly id: string; readonly value: InvitationValueEnvelope }[]> => {
  const verifications = authVerificationsTable()
  const rows = await db
    .select({ id: verifications.id, value: verifications.value })
    .from(verifications)
    .where(like(verifications.identifier, `${INVITATION_IDENTIFIER_PREFIX}%`))
  return rows
    .map((row) => ({ id: row.id, value: decodeInvitationValue(row.value) }))
    .filter((row) => row.value.userId === userId)
}

/**
 * Whether an invitation row names the user, expired or not: the mark of an
 * account an invitation provisioned and that has not accepted it yet (an
 * accepted invitation's row is consumed).
 */
export async function hasInvitationFor(db: PortableDb, userId: string): Promise<boolean> {
  return (await invitationsFor(db, userId)).length > 0
}

/**
 * Delete every pending invitation token issued for a given user, answering
 * the fact a re-invitation carries forward, read before the rows go: `true`
 * when one of them recorded that its invitation created the account, else
 * `undefined` when one of them does not say (a row from an earlier version,
 * whose unknown must not turn into `false`), else `false`.
 *
 * Used when re-issuing an invitation to the same email to ensure only one
 * token is ever live at a time.
 */
export async function deletePendingInvitationsForUser(
  db: PortableDb,
  userId: string
): Promise<boolean | undefined> {
  const stale = await invitationsFor(db, userId)
  if (stale.length === 0) return false
  const verifications = authVerificationsTable()
  await db.delete(verifications).where(
    inArray(
      verifications.id,
      stale.map((row) => row.id)
    )
  )
  return carriedProvisioned(stale.map((row) => row.value))
}

/**
 * The fact a re-invitation carries forward from the rows it replaces: `true`
 * when one says its invitation created the account, `undefined` when one does
 * not say, else `false`.
 */
export const carriedProvisioned = (
  replaced: readonly InvitationValueEnvelope[]
): boolean | undefined => {
  if (replaced.some((value) => value.provisioned === true)) return true
  return replaced.some((value) => value.provisioned === undefined) ? undefined : false
}

/**
 * List every outstanding invitation, newest first, joined to the invitee's
 * `auth.user` row for the address and role the operator needs to act on.
 *
 * EXPIRED ROWS ARE INCLUDED. Filtering them out here would collapse two
 * different operator problems — "it expired, resend it" and "it was never
 * sent" — into one indistinguishable empty list; the caller derives the status
 * from `expiresAt` instead.
 *
 * The invitation TOKEN is never selected. It is the credential that accepts the
 * invitation, and this list is an operator surface that ends up in logs,
 * screenshots and browser history; the row `id` is what identifies an
 * invitation to everything above this layer.
 */
export async function listPendingInvitations(
  db: PortableDb
): Promise<readonly PendingInvitationRow[]> {
  const verifications = authVerificationsTable()
  const users = authUsersTable()

  const rows = await db
    .select({
      id: verifications.id,
      value: verifications.value,
      expiresAt: verifications.expiresAt,
      createdAt: verifications.createdAt,
    })
    .from(verifications)
    .where(like(verifications.identifier, `${INVITATION_IDENTIFIER_PREFIX}%`))

  const decoded = rows.map((row) => ({ row, value: decodeInvitationValue(row.value) }))

  // Accounts are resolved in a SECOND bounded read rather than a SQL join. The
  // join key lives INSIDE the `value` payload, which is a bare id on older rows
  // and a JSON envelope on newer ones, so no single SQL equality can address
  // both — a join would quietly return nothing for one of the two shapes. The
  // `IN` list is bounded by the pending-invitation count.
  const subjectIds = [
    ...new Set([
      ...decoded.map(({ value }) => value.userId),
      ...decoded.flatMap(({ value }) => (value.invitedBy === undefined ? [] : [value.invitedBy])),
    ]),
  ]
  if (subjectIds.length === 0) return []

  const accounts = await db
    .select({ id: users.id, email: users.email, role: users.role })
    .from(users)
    .where(inArray(users.id, subjectIds))
  const accountsById = new Map(accounts.map((account) => [account.id, account]))

  // An invitation whose invitee account is gone is not actionable — there is
  // nobody left to resend to — so it is dropped rather than listed with a blank
  // address.
  return decoded.flatMap(({ row, value }) => {
    const invitee = accountsById.get(value.userId)
    if (!invitee) return []
    const inviter = value.invitedBy === undefined ? undefined : accountsById.get(value.invitedBy)
    return [
      {
        id: row.id,
        userId: value.userId,
        email: invitee.email,
        role: invitee.role,
        // An inviter without an address (one made by phone) is named by none.
        invitedBy: readableAddress(inviter?.email) ?? undefined,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
      },
    ]
  })
}

/**
 * Look up one invitation row by its opaque row id — the identifier the operator
 * surfaces carry, as opposed to the token, which only the invitee ever holds.
 */
export async function findInvitationById(
  db: PortableDb,
  id: string
): Promise<InvitationTokenRow | undefined> {
  const verifications = authVerificationsTable()
  const rows = await db
    .select({
      id: verifications.id,
      identifier: verifications.identifier,
      value: verifications.value,
      expiresAt: verifications.expiresAt,
    })
    .from(verifications)
    .where(
      and(
        eq(verifications.id, id),
        // Scoped to invitation rows so an id belonging to a password-reset or
        // e-mail-verification row cannot be resent or revoked through the
        // invitation endpoints.
        like(verifications.identifier, `${INVITATION_IDENTIFIER_PREFIX}%`)
      )
    )
    .limit(1)

  const row = rows[0]
  if (!row) return undefined

  const { userId, provisioned } = decodeInvitationValue(row.value)
  return {
    id: row.id,
    token: row.identifier.slice(INVITATION_IDENTIFIER_PREFIX.length),
    userId,
    provisioned,
    expiresAt: row.expiresAt,
  }
}
