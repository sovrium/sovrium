/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the two acts that send an invitation (issue, resend) answer about its
 * email, in the caller's language.
 *
 * The answer may carry the invitation's link, which opens the invited account.
 * So it is given to an administrator only, in the answer to her own act, marked
 * `no-store`; it is never logged and is in no list (`invitationHandover`).
 */

import { Effect } from 'effect'
import { getCookie } from 'hono/cookie'
import {
  resolveOperatorLanguageOrEnglish,
  type ConsoleLanguage,
} from '@/application/use-cases/admin/operator-language'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  invitationHandover,
  type InvitationHandover,
} from '@/domain/models/app/languages/invitation-handover-service'
import { LANGUAGE_PREFERENCE_COOKIE } from '@/domain/models/app/languages/language-detection'
import type { AccountRepository } from '@/application/ports/repositories/auth/account-repository'
import type { IssuedInvitation } from '@/application/use-cases/auth/admin-invitation'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * The language the caller reads the console in. A failed read is logged and
 * answers English: the invitation already went out, and only its words depend
 * on it.
 */
export const callerLanguage = (
  c: Context,
  actorUserId: string
): Effect.Effect<ConsoleLanguage, never, AccountRepository> => {
  const preferredLanguage = getCookie(c, LANGUAGE_PREFERENCE_COOKIE)
  return resolveOperatorLanguageOrEnglish({
    actorUserId,
    ...(preferredLanguage === undefined ? {} : { preferredLanguage }),
  })
}

/** The notice, and the link where it may be handed over; the answer is kept by nothing. */
export const handOverInvitation = (
  c: Context,
  issued: { readonly email: string; readonly mailed: boolean; readonly link: string },
  caller: { readonly administrator: boolean; readonly language: ConsoleLanguage },
  app: Readonly<App> | undefined
): InvitationHandover => {
  c.header('Cache-Control', 'no-store')
  return invitationHandover(issued, caller, app?.languages)
}

/** What `invite-user` answers: the account, whether an email left, and what the inviter is told. */
export const issuedInvitationAnswer = (
  c: Context,
  app: Readonly<App> | undefined,
  { user, mailed, link }: IssuedInvitation,
  inviter: { readonly id: string; readonly role: string }
) =>
  Effect.map(callerLanguage(c, inviter.id), (language) => ({
    user: { id: user.id, email: user.email, name: user.name },
    invitationSent: mailed,
    ...handOverInvitation(
      c,
      { email: user.email, mailed, link },
      { administrator: isAdminEquivalent(inviter.role, app ?? {}), language },
      app
    ),
  }))
