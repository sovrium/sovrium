/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Following an invite link: opening it, and asking for an invitation through
 * it.
 *
 *  - A link is JUDGED on every road: the app still declares invite links and
 *    still lists the link's role, the link is live (not revoked, not expired,
 *    not used up) and its creator still holds a creator role. Anything else is
 *    the one `not-found`, the same for an unknown, expired and revoked link.
 *  - Opening writes nothing: it reads the link and answers the role it grants.
 *  - Asking judges the link, then the address (malformed, unreachable, or
 *    outside the link's domains or the app's: `refused`, before anything is
 *    stored or sent), then reserves the hourly counts (per client address and
 *    per link and address: `too-many` before any mail). Then it answers `sent`
 *    at once, the same for every address, and the work runs afterwards in a
 *    background fiber the server tracks: nothing about the address is read
 *    before the answer is produced. A failure there is logged with its cause,
 *    never answered.
 *  - The work: no account, the address receives the invitation the
 *    administrator's invitation sends (`issueAdminInvitation`, every
 *    invitation rule applied, the creator's grants left for the acceptance),
 *    remembered as coming from this link. An account still waiting on an
 *    invitation THIS link sent receives that invitation again (its token
 *    replaced). Any other account, whatever way it signs in, receives a
 *    reminder to sign in and nothing else changes; a banned account receives
 *    nothing.
 *
 * Asking spends no use: a use is counted when an account is made
 * (`invite-link-acceptance.ts`).
 */

import { Cause, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { InviteLinkRepository } from '@/application/ports/repositories/auth/invite-link-repository'
import { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import { Invitations, invitationCall } from '@/application/ports/services/invitations'
import { KeyedTurns } from '@/application/ports/services/keyed-turns'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { reserveHourlySends } from '@/application/use-cases/automations/hourly-send-ceiling'
import { startInTrackedBackground } from '@/application/use-cases/automations/tracked-background'
import {
  INVITE_LINK_ASKS_PER_ADDRESS_PER_HOUR,
  INVITE_LINK_ASKS_PER_CLIENT_PER_HOUR,
  inviteLinkPolicyOf,
  linkStillGrants,
  readInviteLinkAddress,
} from '@/domain/models/app/auth/invite-links-service'
import { mailDisplayNameOf } from '@/domain/models/app/display-name-service'
import { logError } from '@/infrastructure/logging/logger'
import { invitationMailOf, issueAdminInvitation } from './admin-invitation'
import type { InvitationMailer } from '@/application/ports/contracts/invitation-services'
import type { InviteLinkRow } from '@/application/ports/repositories/auth/invite-link-repository'
import type { App } from '@/domain/models/app'

/** What a link road answers, before the route words it. */
export type InviteLinkPageAnswer =
  | { readonly status: 'not-found' }
  | { readonly status: 'refused'; readonly message: string }
  | { readonly status: 'too-many' }
  | { readonly status: 'open'; readonly role: string }
  | { readonly status: 'sent' }

const NOT_FOUND = { status: 'not-found' } as const satisfies InviteLinkPageAnswer

/** A live link and its creator, as the roads judge them. */
interface JudgedLink {
  readonly link: InviteLinkRow
  readonly creatorRole: string | undefined
}

/** The link a secret opens, judged (see the module header), or `undefined`. */
const judge = Effect.fn('auth.judge-invite-link')(function* (app: App, secret: string) {
  const policy = inviteLinkPolicyOf(app)
  if (policy === undefined || secret === '') return undefined
  const link = yield* (yield* InviteLinkRepository).findLiveBySecret(secret, new Date())
  if (link === undefined) return undefined
  // Judged with the creator's role of the moment: moved below the link's role,
  // out of the creators, or gone, and the link is dead.
  const creatorRole = yield* (yield* AuthRepository).getUserRole(link.creatorId)
  return linkStillGrants(app, policy, link.role, creatorRole)
    ? ({ link, creatorRole } satisfies JudgedLink)
    : undefined
})

/** `GET /invite/<secret>`: the role the link grants, or `not-found`. Writes nothing. */
export const openInviteLink = Effect.fn('auth.open-invite-link')(function* (input: {
  readonly app: App
  readonly secret: string
}) {
  const judged = yield* judge(input.app, input.secret)
  return judged === undefined
    ? NOT_FOUND
    : ({ status: 'open', role: judged.link.role } as const satisfies InviteLinkPageAnswer)
})

/**
 * Reserve one ask against the hourly counts: the client address's own, and
 * this link and address's. A refusal reserves nothing more.
 */
const withinHourlyBounds = (clientKey: string, linkId: string, email: string) =>
  Effect.gen(function* () {
    const { inviteLinkAsks } = yield* HourlySendCounts
    const nowMs = Date.now()
    const reserve = (key: string, ceiling: number) =>
      reserveHourlySends(inviteLinkAsks, {
        automation: key,
        wanted: 1,
        ceiling,
        nowMs,
        whole: true,
      })
    if ((yield* reserve(`client:${clientKey}`, INVITE_LINK_ASKS_PER_CLIENT_PER_HOUR)) === 0) {
      return false
    }
    return (yield* reserve(`link:${linkId}:${email}`, INVITE_LINK_ASKS_PER_ADDRESS_PER_HOUR)) > 0
  })

/** Mail an address that already has an account: a reminder to sign in, no invitation. */
const remindToSignIn = (mailer: InvitationMailer, email: string) =>
  Effect.gen(function* () {
    const signInUrl = yield* (yield* ServerOrigin).current
    const remind = mailer.inviteLinkReminder
    if (remind === undefined) return
    // effect-promise: total -- the reminder handler logs and swallows a refused mail itself
    yield* Effect.promise(() => remind({ email, signInUrl }))
  })

/**
 * Whether the account at `userId` is still waiting on an invitation THIS link
 * sent: it was remembered as this link's, and it has no way to sign in yet.
 */
const pendingFromThisLink = (userId: string, linkId: string) =>
  Effect.gen(function* () {
    if ((yield* (yield* InviteLinkRepository).invitationLinkOf(userId)) !== linkId) return false
    const { store } = yield* Invitations
    return !(yield* invitationCall('read the invitee ways in', () =>
      store.hasAnyWayToSignIn(userId)
    ))
  })

/** What an ask's work mails once its writes are done, or nothing. */
type OwedMail =
  | { readonly kind: 'none' }
  | { readonly kind: 'reminder' }
  | {
      readonly kind: 'invitation'
      readonly invitation: Parameters<InvitationMailer['invitation']>[0]
    }

const NO_MAIL = { kind: 'none' } as const satisfies OwedMail

/**
 * Decide what the address is owed and make the writes it needs (see the module
 * header): the look-up, the account and its invitation, the remembered link.
 * No mail is sent here; the mail owed is answered.
 */
const settleAddress = (input: {
  readonly app: App
  readonly judged: JudgedLink
  readonly email: string
  readonly mailer: InvitationMailer
}) =>
  Effect.gen(function* () {
    const { app, judged, email } = input
    const auth = yield* AuthRepository
    // One lookup on the normalised address, before anything is issued.
    const existing = (yield* auth.findUserIdsByEmails([email])).get(email)
    if (existing !== undefined) {
      // A banned account receives nothing, and nothing says so.
      if ((yield* auth.findUserBanState(existing))?.banned === true) return NO_MAIL
      // Any account but one still waiting on this link's own invitation is
      // only reminded: the link changes nothing on it.
      if (!(yield* pendingFromThisLink(existing, judged.link.id))) {
        return { kind: 'reminder' } as const satisfies OwedMail
      }
    }
    const creator = yield* auth.findUserContactById(judged.link.creatorId)
    const issuing = {
      app,
      baseURL: yield* (yield* ServerOrigin).current,
      inviterName: creator?.name ?? mailDisplayNameOf(app),
    }
    const invited = yield* issueAdminInvitation({
      ...issuing,
      authConfig: app.auth,
      emailHandlers: input.mailer,
      // Mailed once the writes are done, outside the address's turn.
      sendsMail: false,
      inviterId: judged.link.creatorId,
      inviterRole: judged.creatorRole,
      // The creator's grants pass on at acceptance, read then.
      inheritScopeAtIssue: false,
      body: { email, role: judged.link.role },
    })
    if (invited.status === 'invited') {
      yield* (yield* InviteLinkRepository).rememberInvitation(invited.user.id, judged.link.id)
      const invitation = invitationMailOf(issuing, yield* Invitations, invited)
      return { kind: 'invitation', invitation } as const satisfies OwedMail
    }
    // The invitation rules refused the address: nothing was sent, and the answer was the same.
    logError('[auth] an invite link sent no invitation', invited.status)
    return NO_MAIL
  })

/** Send the mail an ask's work owes, once its writes are done. */
const sendOwedMail = (mailer: InvitationMailer, email: string, owed: OwedMail) =>
  Effect.gen(function* () {
    if (owed.kind === 'reminder') yield* remindToSignIn(mailer, email)
    if (owed.kind === 'invitation') {
      const { invitation } = owed
      yield* invitationCall('send the invitation', () => mailer.invitation(invitation))
    }
  })

/**
 * The work an ask owes the address, after its answer: a failure is logged
 * with its kind only (its cause can hold the address).
 *
 * The look-up, the writes and the remembered link take the ADDRESS's turn:
 * two asks for one new address answered at once would otherwise both find no
 * account, and the second would race the first's account, invitation and
 * remembered link. Asks for other addresses never wait on it, and the mail is
 * sent after the turn is given back, so a slow mail transport holds no one.
 */
const answerAddressAfterwards = Effect.fn('auth.invite-link-ask-work')(
  function* (input: Parameters<typeof settleAddress>[0]) {
    const { inTurn } = yield* KeyedTurns
    const owed = yield* inTurn(input.email)(settleAddress(input))
    yield* sendOwedMail(input.mailer, input.email, owed)
  },
  (work) =>
    work.pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError(`[auth] an invite-link ask could not be completed (${failureKindOf(cause)})`)
        )
      ),
      // effect-swallow: logged above; the asker was answered before the work, the same for every address, so a failure is never answered.
      Effect.ignore
    )
)

/** The kind of a failure, never its text: a database error's text can carry the address. */
const failureKindOf = (cause: Cause.Cause<unknown>): string => {
  const failure = Cause.squash(cause)
  if (typeof failure === 'object' && failure !== null) {
    const tag = (failure as { readonly _tag?: unknown })._tag
    if (typeof tag === 'string') return tag
    return failure.constructor.name
  }
  return typeof failure
}

/** `POST /invite/<secret>` (see the module header). */
export const askThroughInviteLink = Effect.fn('auth.ask-through-invite-link')(function* (input: {
  readonly app: App
  readonly secret: string
  readonly body: Readonly<Record<string, unknown>>
  readonly clientKey: string
  readonly mailer: InvitationMailer
}) {
  const judged = yield* judge(input.app, input.secret)
  if (judged === undefined) return NOT_FOUND
  const address = readInviteLinkAddress(
    input.body['email'],
    judged.link.allowedEmailDomains,
    input.app
  )
  if (!address.ok) return { status: 'refused', message: address.message } as const
  if (!(yield* withinHourlyBounds(input.clientKey, judged.link.id, address.email))) {
    return { status: 'too-many' } as const
  }
  // Answered now; the address's account is read only by the work, afterwards.
  yield* startInTrackedBackground(
    'mail',
    answerAddressAfterwards({
      app: input.app,
      judged,
      email: address.email,
      mailer: input.mailer,
    })
  )
  return { status: 'sent' } as const satisfies InviteLinkPageAnswer
})
