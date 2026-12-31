/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import { everyStoredFormOf } from '@/infrastructure/auth/better-auth/verification-storage'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { deletePendingPhoneCodes } from './account-purge-phone-codes'
import type { Dialect, TransactionOn } from '@/infrastructure/database/drizzle/layer'

/**
 * The pending tokens of a person, in `auth.verification`, and the statements
 * that remove them when she is erased.
 *
 * The table is one token store shared by Better Auth and Sovrium, and a row
 * names its owner in one of three ways:
 *
 *   - its VALUE is her user id: a password-reset link (`reset-password:<token>`),
 *     an account-deletion link (`delete-account-<token>`), a trusted device
 *     (`trust-device-<random>`), a pending sign-in second step, and an
 *     invitation to her written without an inviter (`invitation:<token>`);
 *   - its value is the invitation envelope naming her as the invitee,
 *     `{"userId":"<her id>","invitedBy":"<id>"}` — see `invitation-queries.ts`.
 *     An invitation she SENT is the invitee's: it stays acceptable, and only
 *     her id leaves it ({@link shedInviterFromInvitations});
 *   - its IDENTIFIER is her address, as Better Auth stores it (lowercased):
 *     the address itself, or one of the email-code identifiers
 *     `<type>-otp-<address>`; or her user id, as the emailed second-step
 *     code `2fa-otp-<user id>!<session id>`.
 *
 * Better Auth stores those identifiers hashed (`verification-storage.ts`), so
 * the address-keyed rows are matched under both forms: hashed, and as an
 * earlier version wrote them. A hashed second-step code row names no id that
 * can be matched: it expires within minutes and names a session the erasure
 * has ended; only the rows an earlier version wrote are matched by prefix.
 *
 * Every value and prefix is a bound parameter. The prefix comparisons use
 * `substr` rather than `LIKE`, so a `%` or `_` in an id or an address is a
 * character, never a wildcard.
 */

/** The email-code kinds Better Auth keys by `<type>-otp-<address>`. */
const EMAIL_CODE_TYPES = ['email-verification', 'sign-in', 'forget-password'] as const

/** `<column>` begins with `prefix`, the prefix bound (and measured by the database). */
const startsWith = (column: 'identifier' | 'value', prefix: string): SQL =>
  sql`substr(${sql.identifier(column)}, 1, length(${prefix})) = ${prefix}`

/**
 * The statements that delete every `auth.verification` row of the erased
 * person. Rows of anybody else are untouched: each predicate matches her id or
 * her address exactly, or a prefix that ends on a delimiter after it.
 *
 * @param userId - The erased person's id.
 * @param email - Her address, when it could be read; without it the
 *   address-keyed rows are skipped rather than matched against an empty string.
 */
export const verificationRowsOf = (
  dialect: Dialect,
  userId: string,
  email: string | undefined
): readonly SQL[] => {
  const table = dialect.sql.authTableRef('verification')
  const byId = [
    sql`DELETE FROM ${table} WHERE value = ${userId}`,
    sql`DELETE FROM ${table}
        WHERE ${startsWith('identifier', 'invitation:')}
          AND ${startsWith('value', `{"userId":${JSON.stringify(userId)},`)}`,
    sql`DELETE FROM ${table} WHERE ${startsWith('identifier', `2fa-otp-${userId}!`)}`,
  ]
  if (email === undefined || email.length === 0) return byId
  const address = email.toLowerCase()
  const identifiers = [
    address,
    ...EMAIL_CODE_TYPES.map((type) => `${type}-otp-${address}`),
  ].flatMap(everyStoredFormOf)
  return [
    ...byId,
    sql`DELETE FROM ${table} WHERE identifier IN (${sql.join(
      identifiers.map((identifier) => sql`${identifier}`),
      sql`, `
    )})`,
  ]
}

/** The invitee an invitation envelope names, when `invitedBy` is `inviterId`. */
const inviteeOfInvitationSentBy = (value: string, inviterId: string): string | undefined => {
  const parsed = parseJsonRecord(value)
  const userId = parsed?.['userId']
  return parsed?.['invitedBy'] === inviterId && typeof userId === 'string' ? userId : undefined
}

/**
 * Take the erased person's id out of the invitations she sent, and keep them.
 *
 * Such an invitation belongs to its invitee, who can still accept it, so the
 * row stays and only the inviter goes — the same verdict the erasure gives her
 * authorship stamps on somebody else's records. The value is rewritten to the
 * bare invitee id, which is how the invitation flow stores an invitation with no
 * recorded inviter (`encodeInvitationValue` in `invitation-queries.ts`), so
 * every reader keeps resolving it. The envelope is matched in memory: its key
 * order is a JSON detail a SQL pattern would have to hard-code.
 */
async function shedInviterFromInvitations(
  { tx, dialect }: TransactionOn,
  userId: string
): Promise<void> {
  const table = dialect.sql.authTableRef('verification')
  const rows = (await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id, value FROM ${table}
        WHERE ${startsWith('identifier', 'invitation:')} AND ${startsWith('value', '{')}`
  )) as readonly { readonly id: string; readonly value: string }[]
  for (const row of rows) {
    const invitee = inviteeOfInvitationSentBy(row.value, userId)
    if (invitee === undefined) continue
    await executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${table} SET value = ${invitee} WHERE id = ${row.id}`
    )
  }
}

/**
 * Delete the sign-in links still pending for the erased person's address.
 *
 * The sign-in link plugin files a link under `magic-link:<digest of its token>`
 * (`storeToken: 'hashed'`, `plugins/magic-link.ts`), so the identifier names
 * nobody; the address the link was sent to is in the row's value,
 * `{"email":"<address>",…}`. The value is parsed in memory, as the invitation
 * envelope is ({@link shedInviterFromInvitations}): its key order and escaping are
 * JSON details a SQL pattern would have to hard-code. The address is compared
 * case-insensitively, and a colleague's link stays.
 *
 * What bounds the read: a link lives `MAGIC_LINK_LIFETIME_MINUTES` (15 minutes)
 * and the daily expired-rows sweep removes it after that, so the rows are the
 * links asked for over about a day. Asking is open to anyone for any address,
 * so the read is still paged by id rather than trusted to be small.
 */

/** Rows read per page. */
const SIGN_IN_LINK_PAGE_SIZE = 500

/** The prefix every sign-in link row's identifier carries. */
const SIGN_IN_LINK_PREFIX = 'magic-link:'

/** Whether a sign-in link row's value names `address` (lowercased) as its recipient. */
export const isSignInLinkTo = (value: string, address: string): boolean => {
  const email = parseJsonRecord(value)?.['email']
  return typeof email === 'string' && email.toLowerCase() === address
}

type SignInLinkRow = { readonly id: string; readonly value: string }

/**
 * Delete, inside the erasure's transaction, every pending sign-in link whose
 * value names `email`, reading the `magic-link:` rows one page at a time.
 */
async function deleteSignInLinksTo(
  { tx, dialect }: TransactionOn,
  email: string,
  after = ''
): Promise<void> {
  const table = dialect.sql.authTableRef('verification')
  const rows = (await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id, value FROM ${table}
        WHERE ${startsWith('identifier', SIGN_IN_LINK_PREFIX)} AND id > ${after}
        ORDER BY id
        LIMIT ${SIGN_IN_LINK_PAGE_SIZE}`
  )) as readonly SignInLinkRow[]
  const address = email.toLowerCase()
  const hers = rows.filter((row) => isSignInLinkTo(row.value, address)).map((row) => row.id)
  if (hers.length > 0) {
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${table} WHERE id IN (${sql.join(
        hers.map((id) => sql`${id}`),
        sql`, `
      )})`
    )
  }
  const last = rows.at(-1)
  if (rows.length === SIGN_IN_LINK_PAGE_SIZE && last !== undefined) {
    await deleteSignInLinksTo({ tx, dialect }, email, last.id)
  }
}

/**
 * Run {@link verificationRowsOf} inside the erasure's transaction, delete the
 * codes texted to her number and the sign-in links mailed to her address, then
 * shed her from the invitations she sent ({@link shedInviterFromInvitations}).
 */
export async function deleteVerificationRows(
  { tx, dialect }: TransactionOn,
  userId: string,
  email: string | undefined
): Promise<void> {
  for (const statement of verificationRowsOf(dialect, userId, email)) {
    await executeRawOn(dialect.kind, tx, statement)
  }
  // The codes texted to her confirmed number, kept apart under its keyed hash.
  await deletePendingPhoneCodes({ tx, dialect }, userId)
  // The sign-in links mailed to her address, which only their value names.
  if (email !== undefined && email.length > 0) await deleteSignInLinksTo({ tx, dialect }, email)
  await shedInviterFromInvitations({ tx, dialect }, userId)
}
