/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'
import {
  CallerFactsMemo,
  IdentityStamp,
  type CallerFacts,
} from '@/application/ports/services/identity-stamp'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { resolveOrganizationStanding } from '@/application/use-cases/auth/organization-standing'
import {
  provesStamped,
  readStampedCookieSession,
  type LibrarySessionAnswer,
  type StampedCookieSession,
} from '@/application/use-cases/tables/stamped-session-read'
import { buildEffectiveRoles, getUserGroups } from '@/application/use-cases/tables/user-groups'
import { isAdminEquivalent } from '@/domain/models/app'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { sessionAdmitsSurface } from '@/domain/models/app/auth/api-key-scope-service'
import { isBanInForce } from '@/domain/models/app/auth/ban-standing-service'
import { isGuestAccount } from '@/domain/models/app/auth/guest-session'
import {
  callerOfSession,
  isHeldByCredential,
  reachOfCaller,
  type OrganizationStanding,
} from '@/domain/models/app/auth/organization-reach-service'
import { standsAsStaff } from '@/domain/models/app/auth/organizations-service'
import { toGrantingRole } from '@/domain/models/app/auth/roles/granting-role-service'
import { logError } from '@/infrastructure/logging/logger'
import { notePageReaderFacts } from '@/infrastructure/server/cache/page-reader-memory'
import { runOnDomain } from '@/infrastructure/server/request-services'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

/**
 * Who a page is drawn for, resolved through the identity stamp as an API
 * request resolves its caller (ADR-070 D8).
 *
 * The stamp is read by the ONE rule the API road reads it by
 * (`stamped-session-read.ts`): never for a key, an `Authorization` header, a
 * request carrying no session cookie or more than one, or an app that limits
 * its sessions; and a memory stands only for the same session and account,
 * under the same stamp, within its ceiling, a session neither expired nor due
 * for its refresh, and not opened through single sign-on.
 *
 * When the stamp vouches, the page costs ONE statement for its reader: her
 * session, her account, her ban and the stamp; her groups, assignment roles
 * and attributes answer from what was learned under that stamp. When it does
 * not, the auth library proves the cookie, and once it proves the very session the stamp read, the
 * page starts remembering her: her role, and her groups when the statement read them, come from the
 * stamped read, so such a page costs no extra statement. Every gate a page passes reads the same
 * facts on both roads: the session's binding to this client, the ban in force, the surface a key
 * was minted for, then the role, groups and assignment roles the page's access and the reads it
 * makes judge her by.
 */

type AuthInstance = Readonly<ReturnType<typeof createAuthInstance>>

/** The stored account a session carries, with the columns plugins add at runtime. */
export interface SessionUser {
  readonly id: string
  readonly email?: string
  readonly emailVerified?: boolean
  readonly name?: string
  readonly role?: string | null
  readonly language?: string | null
  readonly notifyAutomationAlerts?: boolean
  readonly notifyWeeklyDigest?: boolean
  readonly twoFactorEnabled?: boolean | null
  readonly isAnonymous?: boolean | null
}

/** A session with its account's stored role and language beside it, as the page's reads adopt it. */
export const withAccountFacts = (session: UserSession, user: SessionUser): UserSession => ({
  ...session,
  ...(typeof user.role === 'string' ? { storedRole: user.role } : {}),
  ...(typeof user.language === 'string' ? { storedLanguage: user.language } : {}),
})

/** The `signInMethod` a session row carries (a Better Auth additional field), when any. */
const signInMethodOf = (session: object): string | undefined => {
  const value = (session as { readonly signInMethod?: unknown }).signInMethod
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Whether the session stands for a key; one naming an organisation holds the page to it. */
const keyFactsOf = (
  userId: string,
  session: object
): Pick<SessionInfo, 'byKey' | 'heldToOrganization'> => {
  const caller = callerOfSession(userId, session)
  return {
    ...(caller.byKey === true ? { byKey: true } : {}),
    ...(isHeldByCredential(caller) ? { heldToOrganization: true } : {}),
  }
}

/** The mark of a guest account, read with the session: nothing more is read for it. */
const guestMarkOf = (user: SessionUser): Pick<SessionInfo, 'guestAccount'> =>
  isGuestAccount(user) ? { guestAccount: true } : {}

/** What a page's reader belongs to: her groups, and her standing in the app's organisations. */
export interface ReaderMembership {
  readonly groups: readonly string[]
  readonly standing: OrganizationStanding | undefined
}

/**
 * Read what the page's reader belongs to. Her standing comes first: her groups
 * carry the roles she holds inside the organisation she works in.
 */
export const readerMembershipOf = async (
  app: Readonly<App>,
  reading: DomainContext,
  { user, session }: { readonly user: SessionUser; readonly session: object }
): Promise<ReaderMembership> => {
  const caller = callerOfSession(user.id, session)
  const role = toGrantingRole(user.role ?? undefined, app)
  const isAdministrator = standsAsStaff(app, role, caller.signInMethod)
  const standing = await runOnDomain(
    reading,
    resolveOrganizationStanding(app, { ...caller, isAdministrator })
  )
  const reach = reachOfCaller(app, { userId: user.id, isAdministrator, standing }, 'app')
  const groups = await runOnDomain(reading, getUserGroups(user.id).pipe(withinReach(reach)))
  return { groups, standing }
}

/** What a page's reader is drawn from: her account, her session, her groups, her attributes. */
interface ReaderParts {
  readonly user: SessionUser
  readonly session: object
  readonly membership: ReaderMembership
  readonly attributes: Pick<SessionInfo, 'attributes'>
}

/** The reader a page is drawn for, as every page gate and read judges her. */
export const sessionInfoOf = (
  app: Readonly<App>,
  { user, session, membership, attributes }: ReaderParts
): SessionInfo => {
  // An absent, empty or undeclared stored role grants nothing — never the
  // `member` default (the records API judges it the same way).
  const role = toGrantingRole(user.role ?? undefined, app)
  const signInMethod = signInMethodOf(session)
  const { groups, standing } = membership
  return {
    userId: user.id,
    ...attributes,
    role,
    // An account without an address (a guest's, one made by phone): `$user.email` reads nothing.
    ...(readableAddress(user.email) === null ? {} : { email: user.email }),
    emailVerified: user.emailVerified === true, // as stored now, read with the session
    name: user.name,
    // Carried RAW: a stored preference is resolved against the languages of the app being
    // rendered (`SessionInfo.language`); a NULL, an empty string and no column are no choice.
    ...(user.language ? { language: user.language } : {}),
    // The two operator-email preferences, `NOT NULL DEFAULT true`; an absent key stays absent.
    ...(typeof user.notifyAutomationAlerts === 'boolean'
      ? { notifyAutomationAlerts: user.notifyAutomationAlerts }
      : {}),
    ...(typeof user.notifyWeeklyDigest === 'boolean'
      ? { notifyWeeklyDigest: user.notifyWeeklyDigest }
      : {}),
    // The two-step switch, on an app that configures it: a NULL reads `false`.
    ...(app.auth?.twoFactor ? { twoFactorEnabled: user.twoFactorEnabled === true } : {}),
    // The app's admin-equivalent role is unrestricted, as the auth library's admin plugin grants it.
    isUnrestricted: isAdminEquivalent(role, app),
    groups,
    ...(standing === undefined ? {} : { standing }),
    ...keyFactsOf(user.id, session),
    ...guestMarkOf(user),
    // Her role and a `group:<name>` per group: the set every page gate and table gate reads.
    effectiveRoles: buildEffectiveRoles(role, groups),
    ...(signInMethod === undefined ? {} : { signInMethod }),
  }
}

/** The stamp's answer for a page: the reader it vouched, or the auth library to ask, with what it read. */
export type StampedPageReader =
  | { readonly vouched: false; readonly stamped: StampedCookieSession | undefined }
  | { readonly vouched: true; readonly info: SessionInfo | undefined }

/** What reading a page's reader through the stamp needs from the page's session reader. */
interface StampedPageInput {
  readonly authInstance: AuthInstance
  readonly app: Readonly<App>
  readonly domainContext: DomainContext
  readonly headers: Headers
  /** Whether the session was issued to this client (the binding the API also checks). */
  readonly boundHere: (session: UserSession, headers: Headers) => boolean
  readonly ended: WeakSet<Headers>
  readonly resolved: WeakMap<Headers, UserSession>
  readonly attributesOf: (
    app: Readonly<App>,
    domainContext: DomainContext,
    userId: string
  ) => Promise<Pick<SessionInfo, 'attributes'>>
}

/** {@link stampedOf}, before a failure is routed to the auth library. */
const stampedOrThrow = async ({ authInstance, domainContext, headers }: StampedPageInput) => {
  if ((authInstance as { readonly $context?: unknown }).$context === undefined) return undefined
  const library = await authInstance.$context
  const settings = {
    sessionCookieName: library.authCookies.sessionToken.name,
    dontRememberCookieName: library.authCookies.dontRememberToken.name,
    expiresInSeconds: library.sessionConfig.expiresIn,
    updateAgeSeconds: library.sessionConfig.updateAge,
  }
  const header = (name: string): string | undefined => headers.get(name) ?? undefined
  return runOnDomain(domainContext, readStampedCookieSession(header, settings))
}

/**
 * The cookie's session read with the stamp; `undefined` when it is not to be
 * read, anything thrown on the way included (logged, and answered by the auth
 * library).
 */
const stampedOf = async (input: StampedPageInput) => {
  try {
    return await stampedOrThrow(input)
  } catch (error) {
    logError('[AUTH] Identity stamp unreadable for a page; asking the auth library instead', error)
    return undefined
  }
}

/** `domainContext` with `facts` as the request's caller memory: her reads answer from it. */
export const rememberedIn = (domainContext: DomainContext, facts: CallerFacts): DomainContext =>
  Context.add(domainContext, CallerFactsMemo, facts) as DomainContext

/** The reader the stamp vouched for, drawn from her account and what was learned under it. */
const vouchedReader = async (
  input: StampedPageInput,
  read: NonNullable<Awaited<ReturnType<typeof stampedOf>>>['read'],
  facts: CallerFacts
): Promise<SessionInfo> => {
  const { app, domainContext, headers } = input
  const { userId } = read.session
  const remembered = rememberedIn(domainContext, facts)
  const user: SessionUser = { id: userId, ...read.account, role: read.role }
  const membership = await readerMembershipOf(app, remembered, { user, session: read.session })
  const attributes = await input.attributesOf(app, remembered, userId)
  input.resolved.set(headers, withAccountFacts(read.session, user))
  notePageReaderFacts(headers, facts)
  return sessionInfoOf(app, { user, session: read.session, membership, attributes })
}

/**
 * The page's reader through the stamp: `vouched: false` when the stamp does not
 * vouch (the auth library is asked, with what the stamped read found, to start remembering her:
 * {@link rememberProvenPageReader}); otherwise the reader, or none when her session is refused
 * here (another client's, which ends it as the library's road does; a ban in force; a key minted
 * for other surfaces).
 */
export const readStampedPageSession = async (
  input: StampedPageInput
): Promise<StampedPageReader> => {
  const stamped = await stampedOf(input)
  if (stamped?.facts === undefined) return { vouched: false, stamped }
  const { read, facts } = stamped
  if (!input.boundHere(read.session, input.headers)) {
    input.ended.add(input.headers)
    return { vouched: true, info: undefined }
  }
  const banned = isBanInForce(read.banned, read.banExpires, Date.now())
  if (banned || !sessionAdmitsSurface(read.session, 'api'))
    return { vouched: true, info: undefined }
  return { vouched: true, info: await vouchedReader(input, read, facts) }
}

/**
 * Start remembering the page's reader once the auth library's `answer` proves
 * the very session the stamp read, as the API road does: the memory knows her
 * role and groups from the stamped read, and her draw answers from it. A page
 * whose session is turned down here (the library refused it, or it is banned)
 * never reaches this. A failure costs only the memory (logged).
 */
export const rememberProvenPageReader = async (
  { domainContext, headers }: Pick<StampedPageInput, 'domainContext' | 'headers'>,
  stamped: StampedCookieSession | undefined,
  answer: LibrarySessionAnswer
): Promise<CallerFacts | undefined> => {
  if (stamped === undefined || !provesStamped(answer, stamped)) return undefined
  try {
    const facts = await runOnDomain(
      domainContext,
      Effect.flatMap(IdentityStamp, (stamp) => stamp.remember(stamped.credential, stamped.read))
    )
    notePageReaderFacts(headers, facts)
    return facts
  } catch (error) {
    logError('[AUTH] Identity stamp could not remember a page reader; reading live', error)
    return undefined
  }
}
