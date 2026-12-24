/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The verify roads refuse an account an invitation still holds open, before
 * they change anything.
 *
 * Following a sign-in link, entering a mailed code (to sign in, to confirm the
 * address, or to choose a new password), following an address-confirmation
 * link or entering a texted code each gives the account a way in (a confirmed
 * address or number, a password) BEFORE any session is written. The session gate
 * (`invitee-sign-in-gate.ts`) then refuses the session, but the confirmation
 * already gave the account a way in of its own. A token issued before the
 * invitation existed (a sign-in link asked for while sign-up was open) would
 * reach that write once the invitation is pending.
 *
 * So each verify road is judged here, in a `before` hook that runs ahead of the
 * endpoint: the account the token or the body names is found without spending
 * the token (no consume, no sweep), and when it is held open the road answers
 * exactly as it answers an invalid or expired token. Better Auth still
 * verifies the token afterwards for every account that goes on.
 */

import { createAuthMiddleware } from 'better-auth/api'
import { eq } from 'drizzle-orm'
import { decodeJwt } from 'jose'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import {
  authUsersTable,
  authVerificationsTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { findUserByEmail } from './invitation-account-queries'
import { unacceptedInviteeOver, type InviteeQuery } from './invitee-sign-in-gate'
import { refusalFor, type SessionCreateCtx } from './network-session-guard'
import { storedVerificationIdentifier } from './verification-storage'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { BetterAuthPlugin } from 'better-auth'

/** What a verify road names: an address, or a phone number. */
export type VerifyTarget = { readonly email: string } | { readonly phoneNumber: string } | undefined

/** The request a target is read from. */
interface VerifyRequest {
  readonly query?: Readonly<Record<string, unknown>>
  readonly body?: unknown
}

/** A non-empty string, or `undefined`. */
const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** A body field, as text. */
const bodyText = (request: VerifyRequest, name: string): string | undefined =>
  textOf((request.body as Readonly<Record<string, unknown>> | undefined)?.[name])

/**
 * The key the link plugin files a sign-in link's token under: the SHA-256 of
 * the token, base64url without padding, after `magic-link:` (the link plugin
 * stores the token hashed, `plugins/magic-link.ts`), which the library keeps
 * as written ({@link storedVerificationIdentifier}).
 */
export const magicLinkIdentifierOf = async (token: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return `magic-link:${Buffer.from(digest).toString('base64url')}`
}

/** The address a stored sign-in link names, read without spending it. */
const magicLinkAddress = async (db: PortableDb, token: string): Promise<string | undefined> => {
  const verifications = authVerificationsTable()
  const rows = await db
    .select({ value: verifications.value })
    .from(verifications)
    .where(
      eq(verifications.identifier, storedVerificationIdentifier(await magicLinkIdentifierOf(token)))
    )
    .limit(1)
  const value = rows[0]?.value
  if (value === undefined) return undefined
  return textOf(parseJsonRecord(value)?.['email'])
}

/** The address an address-confirmation link's token carries, decoded only (verified later). */
const confirmationLinkAddress = (token: string | undefined): string | undefined => {
  if (token === undefined) return undefined
  try {
    return textOf(decodeJwt(token)['email'])
  } catch {
    return undefined
  }
}

/**
 * Every verify road that confirms an address or a number before it writes a
 * session, and how the account it names is read. The census test reads this
 * table: a verify road added to the auth library is classed here or fails it.
 */
export const VERIFY_ROADS: Readonly<
  Record<string, (request: VerifyRequest, db: PortableDb) => Promise<VerifyTarget>>
> = {
  '/magic-link/verify': async (request, db) => {
    const token = textOf(request.query?.['token'])
    const email = token === undefined ? undefined : await magicLinkAddress(db, token)
    return email === undefined ? undefined : { email }
  },
  '/sign-in/email-otp': async (request) => {
    const email = bodyText(request, 'email')
    return email === undefined ? undefined : { email }
  },
  '/email-otp/verify-email': async (request) => {
    const email = bodyText(request, 'email')
    return email === undefined ? undefined : { email }
  },
  '/email-otp/reset-password': async (request) => {
    const email = bodyText(request, 'email')
    return email === undefined ? undefined : { email }
  },
  '/verify-email': async (request) => {
    const email = confirmationLinkAddress(textOf(request.query?.['token']))
    return email === undefined ? undefined : { email }
  },
  '/phone-number/verify': async (request) => {
    const phoneNumber = bodyText(request, 'phoneNumber')
    return phoneNumber === undefined ? undefined : { phoneNumber }
  },
}

/** The id of the account a target names, if one does. */
const accountOf = async (db: PortableDb, target: VerifyTarget): Promise<string | undefined> => {
  if (target === undefined) return undefined
  if ('email' in target) return (await findUserByEmail(db, target.email))?.id
  const users = authUsersTable()
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.phoneNumber, target.phoneNumber))
    .limit(1)
  return rows[0]?.id
}

/**
 * Judge one verify request: a road naming an account an invitation holds open
 * throws the answer it gives an invalid token (the link roads' error redirect,
 * the code roads' invalid-code error), word for word, before the endpoint
 * runs. Any other request goes on untouched.
 */
export const refuseVerifyOfInvitee = async (
  rawCtx: unknown,
  db: PortableDb,
  isInvitee: InviteeQuery = unacceptedInviteeOver(db)
): Promise<void> => {
  const ctx = (rawCtx ?? {}) as SessionCreateCtx & VerifyRequest
  const read = VERIFY_ROADS[ctx.path ?? '']
  if (read === undefined) return
  const userId = await accountOf(db, await read(ctx, db))
  if (userId === undefined || !(await isInvitee(userId))) return
  const refusal = refusalFor(ctx)
  if (refusal !== false) throw refusal
}

/** The plugin running the judgement before every verify road, over the instance's database. */
export const buildInviteeVerifyGuardPlugin = (db: PortableDb | undefined): BetterAuthPlugin[] =>
  db === undefined
    ? []
    : [
        {
          id: 'sovrium-invitee-verify-guard',
          hooks: {
            before: [
              {
                matcher: (ctx) => ctx.path !== undefined && ctx.path in VERIFY_ROADS,
                handler: createAuthMiddleware(async (ctx) => {
                  await refuseVerifyOfInvitee(ctx, db)
                }),
              },
            ],
          },
        },
      ]
