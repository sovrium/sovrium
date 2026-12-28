/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Accept an invitation to a customer organisation, and what the page its
 * message links to shows.
 *
 * Two people accept. One signed in with the address it was sent to: her
 * membership is all that is written. One with no account, who proves with the
 * token of the link that she read the message: her account is opened with the
 * app's default role, she is signed in, and she joins. The id of an invitation,
 * which the person who invites is given, opens nothing by itself.
 *
 * An invitation accepted, cancelled, past its date, sent to somebody else or to
 * an organisation that is full are one and the same `absent`.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  OrganizationInvitationRepository,
  type OrganizationInvitationRecord,
} from '@/application/ports/repositories/auth/organization-invitation-repository'
import { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { invitationCall, Invitations } from '@/application/ports/services/invitations'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { shownInviterName } from '@/domain/models/app/auth/organization-inviter-name-service'
import { parsePeoplePerOrganization } from '@/domain/models/process-env/people-per-organization'
import { logError } from '@/infrastructure/logging/logger'
import { membershipOf, organizationRoleOf } from './active-organization'
import { refusalOfChosenPassword } from './chosen-password'
import { OrganizationEngineError } from './customer-organizations'
import { isOrganizationFull } from './organization-invitations'
import type { OrganizationInvitationEngine } from '@/application/ports/contracts/organization-invitation-engine'
import type { App } from '@/domain/models/app'

/** Somebody signed in. */
interface SignedInPerson {
  readonly userId: string
  readonly headers: Headers
}

/** What an acceptance names. */
export interface InvitationAcceptance {
  readonly invitationId: string
  /** What the link of the message carries, when she comes from it. */
  readonly token: string | undefined
  /** `undefined` for a visitor, and for a guest account. */
  readonly person: SignedInPerson | undefined
  /** What a person with no account chooses. */
  readonly password: string | undefined
  readonly name: string | undefined
}

const now = Effect.sync(() => new Date())

const findWaiting = Effect.fnUntraced(function* (invitationId: string) {
  return yield* (yield* OrganizationInvitationRepository).findWaiting(invitationId, yield* now)
})

/**
 * Whether `userId` is the account the invitation was sent to: its address, and
 * one she proved hers, by the app's verification or by reading the message.
 */
const isAddressee = Effect.fnUntraced(function* (
  { email }: OrganizationInvitationRecord,
  userId: string,
  readMessage: boolean
) {
  const accounts = yield* AuthRepository
  const address = readMessage
    ? (yield* accounts.findUserContactById(userId))?.email
    : yield* accounts.findConfirmedEmailById(userId)
  return address?.toLowerCase() === email.toLowerCase()
})

/**
 * Join, once every check passed. Two people joining at the same moment may both
 * have found room, so past the operator's number the last to arrive is taken
 * back, in a transaction of its own ({@link OrganizationMemberRepository}).
 */
const join = Effect.fnUntraced(function* (
  engine: OrganizationInvitationEngine,
  { id: invitationId, organizationId }: OrganizationInvitationRecord,
  { userId, headers }: SignedInPerson
) {
  const accepted = yield* Effect.tryPromise({
    try: () => engine.accept({ headers, invitationId }),
    catch: (cause) => new OrganizationEngineError({ cause }),
  })
  if (!accepted) return undefined
  const limit = parsePeoplePerOrganization(yield* ProcessEnv)
  if (limit !== undefined) {
    const members = yield* OrganizationMemberRepository
    const settled = yield* members.settleJoining({ organizationId, userId, invitationId, limit })
    if (settled === 'full') return undefined
  }
  return yield* (yield* OrganizationRepository).findMembership(userId, organizationId)
})

/** Accept as somebody signed in. */
const acceptSignedIn = Effect.fnUntraced(function* (
  engine: OrganizationInvitationEngine,
  invitation: OrganizationInvitationRecord,
  person: SignedInPerson,
  readMessage: boolean
) {
  if (!(yield* isAddressee(invitation, person.userId, readMessage))) {
    return { kind: 'absent' } as const
  }
  const repository = yield* OrganizationRepository
  if ((yield* repository.findMembership(person.userId, invitation.organizationId)) !== undefined) {
    return { kind: 'already-member' } as const
  }
  if (yield* isOrganizationFull(invitation.organizationId)) return { kind: 'absent' } as const
  const membership = yield* join(engine, invitation, person)
  return membership === undefined
    ? ({ kind: 'absent' } as const)
    : ({ kind: 'joined', organization: membershipOf(membership), cookies: [] } as const)
})

/** Take back an account opened for an acceptance that did not end in joining. */
const eraseOpenedAccount = (userId: string) =>
  Invitations.use(({ store }) =>
    invitationCall('erase the account just opened', () => store.eraseProvisionedAccount(userId))
  ).pipe(
    // effect-swallow: the acceptance's own outcome is the one she is told; an account left behind is logged with its id for the operator.
    Effect.catchCause((cause) =>
      Effect.sync(() =>
        logError('[organizations] an account opened from an invitation was not removed', cause, {
          'user.id': userId,
        })
      )
    ),
    Effect.asVoid
  )

/** Whether a person chooses a password in this app. */
const signsInWithPassword = (app: App): boolean =>
  app.auth?.strategies?.some(({ type }) => type === 'emailAndPassword') === true

/** Open the account of an invited address; `undefined` when it has one after all. */
const openAccount = Effect.fnUntraced(function* (
  app: App,
  { email }: OrganizationInvitationRecord,
  chosen: { readonly name: string | undefined; readonly password: string }
) {
  const { store, engine } = yield* Invitations
  const existing = invitationCall('find the invited account', () => store.findUserByEmail(email))
  if ((yield* existing) !== undefined) return undefined
  const name = chosen.name?.trim() ?? ''
  const userId = yield* invitationCall('open the invited account', () =>
    engine.createUser({
      email,
      name: name === '' ? email.slice(0, email.indexOf('@')) : name,
      // Never more than a sign-up gives: no invitation names an app role.
      role: app.auth?.defaultRole ?? 'member',
      password: chosen.password,
    })
  ).pipe(
    // The same link sent twice at once: the second finds the address taken.
    Effect.catch((failure) =>
      Effect.flatMap(existing, (taken) =>
        taken === undefined ? Effect.fail(failure) : Effect.undefined
      )
    )
  )
  if (userId === undefined) return undefined
  // Whoever holds the link read the message, so the address is hers.
  yield* invitationCall('verify the invited address', () =>
    store.markUserEmailVerified(userId)
  ).pipe(Effect.onError(() => eraseOpenedAccount(userId)))
  return userId
})

/** Accept as somebody with no account, on the proof of the message. */
const acceptWithNewAccount = Effect.fnUntraced(function* (
  app: App,
  engine: OrganizationInvitationEngine,
  invitation: OrganizationInvitationRecord,
  chosen: Pick<InvitationAcceptance, 'password' | 'name'>
) {
  const services = yield* Invitations
  const { email, organizationId } = invitation
  const account = yield* invitationCall('find the invited account', () =>
    services.store.findUserByEmail(email)
  )
  if (account !== undefined || !signsInWithPassword(app)) return { kind: 'sign-in' } as const
  if (yield* isOrganizationFull(organizationId)) return { kind: 'absent' } as const
  const { password = '', name } = chosen
  const refusal = yield* refusalOfChosenPassword(services.engine, app.auth, password)
  if (refusal !== undefined) {
    return { kind: 'invalid', message: refusal.message, code: refusal.code } as const
  }
  const userId = yield* openAccount(app, invitation, { name, password })
  if (userId === undefined) return { kind: 'sign-in' } as const

  return yield* Effect.gen(function* () {
    const { headers, cookies } = yield* Effect.tryPromise({
      try: () => engine.signIn({ email, password }),
      catch: (cause) => new OrganizationEngineError({ cause }),
    })
    const membership = yield* join(engine, invitation, { userId, headers })
    if (membership === undefined) {
      yield* eraseOpenedAccount(userId)
      return { kind: 'absent' } as const
    }
    return { kind: 'joined', organization: membershipOf(membership), cookies } as const
  }).pipe(Effect.onError(() => eraseOpenedAccount(userId)))
})

/** Accept an invitation: the organisation joined, or the one reason nobody joined. */
export const acceptOrganizationInvitation = Effect.fn('auth.organization-invitations.accept')(
  function* (app: App, engine: OrganizationInvitationEngine, acceptance: InvitationAcceptance) {
    const { invitationId, token, person, password, name } = acceptance
    const readMessage = token !== undefined && engine.provesMessage(invitationId, token)
    if (person === undefined && token === undefined) return { kind: 'visitor' } as const
    if (person === undefined && !readMessage) return { kind: 'absent' } as const
    const invitation = yield* findWaiting(invitationId)
    if (invitation === undefined) return { kind: 'absent' } as const
    return person === undefined
      ? yield* acceptWithNewAccount(app, engine, invitation, { password, name })
      : yield* acceptSignedIn(engine, invitation, person, readMessage)
  }
)

/**
 * What the link of a message opens, for whoever opened it. `unavailable` says
 * nothing of why: an invitation that never existed reads as one that ended.
 * Somebody signed in with another address is told neither who invites nor as
 * what; nobody is ever told the inviter's address.
 */
export const openOrganizationInvitation = Effect.fn('auth.organization-invitations.open')(
  function* (
    app: App,
    engine: OrganizationInvitationEngine,
    link: Pick<InvitationAcceptance, 'invitationId' | 'token' | 'person'>
  ) {
    const { invitationId, token, person } = link
    if (token === undefined || !engine.provesMessage(invitationId, token)) {
      return { kind: 'unavailable' } as const
    }
    const invitation = yield* findWaiting(invitationId)
    if (invitation === undefined || (yield* isOrganizationFull(invitation.organizationId))) {
      return { kind: 'unavailable' } as const
    }
    const { organizationName, email, expiresAt } = invitation
    const invited = {
      organizationName,
      email,
      inviterName: shownInviterName(invitation.inviter),
      role: organizationRoleOf(invitation.role),
      expiresAt,
    }
    if (person !== undefined) {
      return (yield* isAddressee(invitation, person.userId, true))
        ? ({ kind: 'join', ...invited } as const)
        : ({ kind: 'somebody-else', organizationName, email } as const)
    }
    const { store } = yield* Invitations
    const account = yield* invitationCall('find the invited account', () =>
      store.findUserByEmail(email)
    )
    const opens = account === undefined && signsInWithPassword(app)
    return { kind: opens ? 'open-account' : 'sign-in', ...invited } as const
  }
)
