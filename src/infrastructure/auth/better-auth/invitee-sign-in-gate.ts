/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The account an invitation provisions is entered by accepting that
 * invitation, and by no other road, until it is accepted.
 *
 * An invitation creates the account at once, holding the invited role and no
 * way in, so that acceptance can set its password. Until then the account is
 * a placeholder: it is marked by its invitation row (live or expired; an
 * accepted one is consumed), and by having no way in of its own (no password,
 * no linked identity, no passkey, no confirmed number or address). An account
 * that got a way in another way (an administrator set its password) is not a
 * placeholder any more, and is judged like every other one.
 *
 * Every road that could open it by its address is closed here, in three
 * places, so that a road added later is closed by construction:
 *
 *  - the mailers ({@link withInviteeMailGate}): no sign-in link, mailed code,
 *    reset link or verification link goes to its address. The request is
 *    answered as for an unknown address, and the check runs where the mail is
 *    sent, after the answer, so it adds no time to the answer;
 *  - the account write ({@link refusesProviderLinkToInvitee}): a social or
 *    single sign-on identity is never attached to it by address;
 *  - the session write ({@link refuseSessionOfUnacceptedInvitee}): whatever
 *    road reaches it, no session is opened for it, each road failing as it
 *    fails for a wrong credential.
 *
 * Accepting the invitation consumes its row and sets the password before the
 * session it opens is written, so that session is not refused.
 */

import { logError } from '@/infrastructure/logging/logger'
import { findUserByEmail, hasAnyWayToSignIn } from './invitation-account-queries'
import { hasInvitationFor } from './invitation-queries'
import { refusalFor, type SessionCreateCtx } from './network-session-guard'
import type { createEmailHandlers } from './email-handlers'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** Whether an account (by id) is a placeholder an invitation holds open. */
export type InviteeQuery = (userId: string) => Promise<boolean>

/**
 * Whether the account `userId` was provisioned by an invitation not accepted
 * yet and has no way in of its own.
 *
 * The ways in are read first: they are keyed by the account, while finding its
 * invitation reads every invitation row. Almost every account reaching a
 * sign-in has a way in, so most checks end there.
 */
export const unacceptedInviteeOver =
  (db: PortableDb): InviteeQuery =>
  async (userId) =>
    !(await hasAnyWayToSignIn(db, userId)) && (await hasInvitationFor(db, userId))

/** The id of the account holding `email`, or `undefined` when none holds it. */
export type AccountAt = (email: string) => Promise<string | undefined>

/** Whether the account at `email` is such a placeholder; `false` when no account holds it. */
const unacceptedAddressOf =
  (isInvitee: InviteeQuery, accountAt: AccountAt) =>
  async (email: string): Promise<boolean> => {
    const userId = await accountAt(email)
    return userId !== undefined && isInvitee(userId)
  }

/** The email handlers the auth instance sends through. */
type EmailHandlers = Readonly<ReturnType<typeof createEmailHandlers>>

/**
 * `send`, withheld from a placeholder's address. A check that fails sends
 * nothing (logged): a mail that cannot be cleared is not sent.
 */
const withheldFrom =
  <D>(send: (data: D) => Promise<void>, addressOf: (data: D) => string) =>
  (closed: (email: string) => Promise<boolean>) =>
  async (data: D): Promise<void> => {
    const refused = await closed(addressOf(data)).catch((error: unknown) => {
      logError('[auth] could not tell whether an address is an invitee; nothing was mailed', error)
      return true
    })
    if (!refused) await send(data)
  }

/**
 * The email handlers, with the five mailed roads (a reset link, a link to
 * choose a password, a verification link, a sign-in link, a mailed code)
 * sending nothing to the
 * address of an account an invitation holds open. Every other mail (the
 * invitation itself among them) is unchanged.
 */
export const withInviteeMailGate = (
  handlers: EmailHandlers,
  db: PortableDb,
  isInvitee: InviteeQuery = unacceptedInviteeOver(db),
  accountAt: AccountAt = async (email) => (await findUserByEmail(db, email))?.id
): EmailHandlers => {
  const closed = unacceptedAddressOf(isInvitee, accountAt)
  return {
    ...handlers,
    passwordReset: withheldFrom(handlers.passwordReset, (data) => data.user.email)(closed),
    choosePassword: withheldFrom(handlers.choosePassword, (data) => data.user.email)(closed),
    verification: withheldFrom(handlers.verification, (data) => data.user.email)(closed),
    magicLink: withheldFrom(handlers.magicLink, (data) => data.user.email)(closed),
    emailOtp: withheldFrom(handlers.emailOtp, (data) => data.email)(closed),
  }
}

/**
 * The `account.create.before` half: `true` when the account about to be
 * written attaches a provider's identity (anything but the password row) to a
 * placeholder, which no provider's word may enter.
 */
export const refusesProviderLinkToInvitee = async (
  account: Readonly<Record<string, unknown>>,
  isInvitee: InviteeQuery
): Promise<boolean> => {
  const { userId, providerId } = account
  if (providerId === 'credential' || typeof userId !== 'string') return false
  return isInvitee(userId)
}

/**
 * The `session.create.before` half: `false` or a thrown answer when the
 * session about to be written is for a placeholder, `undefined` otherwise. The
 * refusal is the one each road gives a wrong credential, so the answer says
 * nothing about the address.
 */
export const refuseSessionOfUnacceptedInvitee = async (
  userId: unknown,
  rawCtx: unknown,
  isInvitee: InviteeQuery
): Promise<false | undefined> => {
  if (typeof userId !== 'string' || !(await isInvitee(userId))) return undefined
  const ctx = (rawCtx ?? {}) as SessionCreateCtx
  if (ctx.path === undefined) return false
  const refusal = refusalFor(ctx)
  if (refusal === false) return false
  throw refusal
}
