/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Guest accounts (`auth.strategies[].type: anonymous`) where the auth library
 * writes accounts.
 *
 *  - A GUEST SIGN-IN writes an account holding the strategy's role and the
 *    engine's placeholder address ({@link guestCreation}).
 *  - A SIGN-UP FROM A GUEST SESSION keeps the guest account: the account the
 *    sign-up would write is written over the guest row instead, the same id,
 *    so what the guest made stays hers. Every sign-up rule has run by then
 *    (the library writes the account last), and the row is claimed by
 *    compare-and-set on `isAnonymous`, so two sign-ups never both keep it
 *    ({@link withGuestUpgrades}). The library's own default (a new account,
 *    the guest one deleted) is never used.
 */

import { randomUUID } from 'node:crypto'
import { APIError, getSessionFromCtx } from 'better-auth/api'
import {
  anonymousStrategyOf,
  GUEST_SIGN_IN_PATH,
  guestRoleRefusal,
  isGuestPlaceholderAddress,
  ROLE_RESERVED_FOR_GUESTS_CODE,
} from '@/domain/models/app/auth/anonymous-sign-in-service'
import {
  sessionEnded,
  sessionLimitsOf,
  sessionTimedOut,
  type SessionLimits,
} from '@/domain/models/app/auth/session-limits-service'
import { logError } from '@/infrastructure/logging/logger'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { Auth } from '@/domain/models/app/auth'
import type { GenericEndpointContext } from '@better-auth/core'
import type { drizzleAdapter } from 'better-auth/adapters/drizzle'

type AuthAdapterFactory = ReturnType<typeof drizzleAdapter>

/**
 * One sign-up keeping a guest account: the account, and whether its write won
 * the claim. Each request holds its own claim, so two upgrades of one guest
 * never touch each other's.
 */
export interface GuestUpgradeClaim {
  readonly userId: string
  readonly won: boolean
  /** The guest session the sign-up came from. */
  readonly token: string
  /** When the claim was made: a session of the account opened before it is a guest's. */
  readonly at: number
}

/** The guest upgrades under way, by claim id (one per request). */
export type GuestUpgrades = Map<string, GuestUpgradeClaim>

/**
 * The key a sign-up's account write carries its claim id under, from the
 * hook that made the claim to the adapter write that settles it. A symbol, so
 * it is never a column the store sees.
 */
export const GUEST_UPGRADE_CLAIM: unique symbol = Symbol('sovrium.guestUpgradeClaim')

/** A registry of guest upgrades, one per auth instance. */
export const makeGuestUpgrades = (): GuestUpgrades => new Map()

/** How long a claim waits for its write: a claim older than this never had one. */
export const GUEST_UPGRADE_CLAIM_LIFETIME_MS = 60_000

/**
 * Forget the claims older than {@link GUEST_UPGRADE_CLAIM_LIFETIME_MS}: a
 * sign-up refused after its claim (a rule of the library, a failed write)
 * never settles it, and the registry must not grow with them. Run on each
 * new claim.
 */
export const forgetStaleUpgradeClaims = (upgrades: GuestUpgrades, now: number): void => {
  for (const [claim, held] of upgrades) {
    if (now - held.at > GUEST_UPGRADE_CLAIM_LIFETIME_MS) upgrades.delete(claim)
  }
}

/**
 * The roads a guest session may sign up through and keep her account: an
 * address and a password, a mailed link or code, a social or single sign-on
 * identity no account holds. Any other road that writes an account (an
 * invitation accepted, an administrator's creation) writes a new one.
 */
const UPGRADE_PATHS: ReadonlySet<string> = new Set([
  '/sign-up/email',
  '/magic-link/verify',
  '/sign-in/email-otp',
  '/email-otp/verify-email',
])
const UPGRADE_PATH_PREFIXES: readonly string[] = ['/callback/', '/sso/callback/']

const isUpgradePath = (path: string | undefined): boolean =>
  path !== undefined &&
  (UPGRADE_PATHS.has(path) || UPGRADE_PATH_PREFIXES.some((prefix) => path.startsWith(prefix)))

/** The endpoint context a database hook receives, as these rules read it. */
export interface GuestHookCtx {
  readonly path?: string
}

/** The guest session a request carries, as the upgrade reads it. */
export interface GuestSessionRead {
  readonly userId: string
  readonly token: string
  readonly createdAt: Date | string | number
  readonly updatedAt: Date | string | number
  readonly impersonatedBy?: string | null | undefined
}

/**
 * Whether the guest session may authorise an upgrade under the app's session
 * limits (`auth.sessions`): judged as the session read judges every session,
 * idle and absolute timeouts and, with `single`, a newer session of the
 * account. The upgrade reads the session inside the library's account write,
 * where the session read's own judgement does not run, so it is judged here.
 * `newerOwnSession` is asked only when `single` needs it.
 */
export const guestSessionStands = async (
  limits: SessionLimits | undefined,
  session: GuestSessionRead,
  newerOwnSession: () => Promise<boolean>,
  now: number
): Promise<boolean> => {
  if (limits === undefined) return true
  if (sessionTimedOut(limits, session, now)) return false
  if (!limits.single) return true
  return !sessionEnded(limits, session, await newerOwnSession(), now)
}

/** The library's internal adapter, as the upgrade reads an account's sessions. */
interface SessionList {
  readonly context?: {
    readonly internalAdapter?: {
      readonly listSessions: (
        userId: string
      ) => Promise<readonly { readonly createdAt: unknown; readonly impersonatedBy?: unknown }[]>
    }
  }
}

/** Whether the account holds a session, not an impersonation, opened after `session`. */
const newerOwnSessionOf =
  (ctx: GuestHookCtx, session: GuestSessionRead) => async (): Promise<boolean> => {
    const listed =
      (await (ctx as SessionList).context?.internalAdapter?.listSessions(session.userId)) ?? []
    const opened = new Date(session.createdAt).getTime()
    return listed.some(
      (other) =>
        !(typeof other.impersonatedBy === 'string' && other.impersonatedBy !== '') &&
        new Date(other.createdAt as string).getTime() > opened
    )
  }

/**
 * The guest session the request carries, if any and if the session limits
 * leave it standing: a guest cookie ended by idle, absolute or `single` is
 * read as no session, so the sign-up is one from no session.
 */
const guestSessionOf = async (
  ctx: GuestHookCtx,
  limits: SessionLimits | undefined
): Promise<{ readonly userId: string; readonly token: string } | undefined> => {
  const found = await getSessionFromCtx<{ isAnonymous?: boolean | null }>(
    ctx as GenericEndpointContext,
    { disableRefresh: true }
  ).catch(() => null)
  if (found?.user.isAnonymous !== true) return undefined
  const session: GuestSessionRead = {
    userId: found.user.id,
    token: found.session.token,
    createdAt: found.session.createdAt,
    updatedAt: found.session.updatedAt,
    impersonatedBy: (found.session as { readonly impersonatedBy?: string | null }).impersonatedBy,
  }
  const stands = await guestSessionStands(
    limits,
    session,
    newerOwnSessionOf(ctx, session),
    Date.now()
  )
  return stands ? { userId: session.userId, token: session.token } : undefined
}

/**
 * Whether `user` is the account a guest sign-in writes: the anonymous
 * strategy is declared, the request is a guest sign-in, and the address is
 * the engine's placeholder. Only such an account is written without an
 * address its owner can reach.
 */
export const isGuestCreation = (
  user: Readonly<Record<string, unknown>>,
  ctx: GuestHookCtx | null,
  authConfig: Auth | undefined
): boolean =>
  anonymousStrategyOf({ auth: authConfig }) !== undefined &&
  ctx?.path === GUEST_SIGN_IN_PATH &&
  user['isAnonymous'] === true &&
  isGuestPlaceholderAddress(user['email'])

/**
 * The account the library is about to write, as guest accounts make it:
 *  - a guest sign-in's account, holding the strategy's role;
 *  - a sign-up from a guest session, written over the guest account (its id),
 *    no longer a guest, the guest session remembered so it is ended after;
 *  - any other account, unchanged.
 */
export const guestCreation = async (
  user: Readonly<Record<string, unknown>>,
  ctx: GuestHookCtx | null,
  authConfig: Auth | undefined,
  upgrades: GuestUpgrades
): Promise<Readonly<Record<string, unknown>>> => {
  const strategy = anonymousStrategyOf({ auth: authConfig })
  if (strategy === undefined) return user
  if (isGuestCreation(user, ctx, authConfig)) return { ...user, role: strategy.role }
  // Whatever writes it (an administrator, a seed, an automation, a binding the
  // server makes), no other account is written holding the guest role.
  const reserved = guestRoleRefusal({ auth: authConfig }, user['role'])
  if (reserved !== undefined) {
    throw APIError.from('BAD_REQUEST', { message: reserved, code: ROLE_RESERVED_FOR_GUESTS_CODE })
  }
  if (ctx === null) return { ...user, isAnonymous: false }
  if (!isUpgradePath(ctx.path)) return { ...user, isAnonymous: false }
  // A guest session is never a provider's: the providers are not read.
  const guest = await guestSessionOf(ctx, sessionLimitsOf(authConfig, undefined))
  if (guest === undefined) return { ...user, isAnonymous: false }
  const claim = randomUUID()
  const now = Date.now()
  forgetStaleUpgradeClaims(upgrades, now)
  upgrades.set(claim, { userId: guest.userId, won: false, token: guest.token, at: now })
  return { ...user, id: guest.userId, isAnonymous: false, [GUEST_UPGRADE_CLAIM]: claim }
}

/** What the wrapper calls on the library's adapter. */
interface UserWrites {
  readonly update: (query: {
    readonly model: string
    readonly where: readonly { readonly field: string; readonly value: unknown }[]
    readonly update: Readonly<Record<string, unknown>>
  }) => Promise<unknown>
}

/** The `create` call's first argument, as the wrapper reads it. */
interface CreateQuery {
  readonly model?: unknown
  readonly data?: Readonly<Record<string | symbol, unknown>>
}

/**
 * The guest row written with the account a sign-up from its session would
 * write, claimed by compare-and-set (`isAnonymous` from true to false in the
 * write that sets the address). The write that loses changes nothing, removes
 * only its own claim and fails, so its sign-up is answered as refused; the
 * winner's claim is marked won for the settlement after the write.
 */
export const keepGuestAccount = async (
  writes: UserWrites,
  upgrades: GuestUpgrades,
  claim: string,
  data: Readonly<Record<string | symbol, unknown>>
): Promise<unknown> => {
  const held = upgrades.get(claim)
  if (held === undefined) throw new Error('The guest upgrade holds no claim')
  const { id: _id, createdAt: _createdAt, [GUEST_UPGRADE_CLAIM]: _claim, ...fields } = data
  const kept = await writes.update({
    model: 'user',
    where: [
      { field: 'id', value: held.userId },
      { field: 'isAnonymous', value: true },
      // A guest the retention sweep has claimed for erasure is not upgraded.
      { field: 'scheduledErasureAt', value: null },
    ],
    update: fields as Readonly<Record<string, unknown>>,
  })
  if (kept === null || kept === undefined) {
    upgrades.delete(claim)
    throw new Error('The guest account was already upgraded')
  }
  upgrades.set(claim, { ...held, won: true })
  return kept
}

/**
 * `adapter` with its account write for a guest upgrade turned into an update
 * of the guest row, claimed only while it is still a guest (a second sign-up
 * from the same session finds it upgraded and fails). Every other call passes
 * untouched. A transaction's adapter is wrapped the same way: the library
 * writes a sign-up's account inside one.
 */
const keepingGuests = <A extends object>(adapter: A, upgrades: GuestUpgrades): A =>
  new Proxy(adapter, {
    get(target, property, receiver): unknown {
      const value: unknown = Reflect.get(target, property, receiver)
      if (typeof value !== 'function') return value
      if (property === 'transaction') {
        const transaction = value as (cb: (trx: object) => unknown) => unknown
        return (cb: (trx: object) => unknown): unknown =>
          transaction.apply(target, [(trx: object) => cb(keepingGuests(trx, upgrades))])
      }
      if (property !== 'create') return value
      const create = value as (...a: readonly unknown[]) => Promise<unknown>
      return async (...args: readonly unknown[]): Promise<unknown> => {
        const query = args[0] as CreateQuery | undefined
        const claim = query?.data?.[GUEST_UPGRADE_CLAIM]
        if (query?.model !== 'user' || typeof claim !== 'string' || !upgrades.has(claim)) {
          return create.apply(target, [...args])
        }
        // eslint-disable-next-line sovrium/no-double-assertion -- the library types its adapter's writes generically per model; only the account update is made through it
        return keepGuestAccount(target as unknown as UserWrites, upgrades, claim, query.data ?? {})
      }
    },
  })

/** The adapter factory, every adapter it builds keeping guest accounts on upgrade. */
export const withGuestUpgrades =
  (factory: AuthAdapterFactory, upgrades: GuestUpgrades): AuthAdapterFactory =>
  (options) =>
    keepingGuests(factory(options), upgrades)

/** The library's internal adapter, as the after hook reads it. */
interface SessionDeletion {
  readonly context?: {
    readonly internalAdapter?: {
      readonly listSessions: (
        userId: string
      ) => Promise<readonly { readonly token: string; readonly createdAt: unknown }[]>
      readonly deleteSessions: (tokens: string[]) => Promise<unknown>
    }
  }
}

/**
 * End the guest's sessions of `claim`'s account: the one the sign-up came
 * from, and any opened before the second of the claim (a store may keep
 * whole seconds), never the one the sign-up opens after its account write.
 */
const endGuestSessions = async (ctx: unknown, claim: GuestUpgradeClaim) => {
  const adapter = (ctx as SessionDeletion | null)?.context?.internalAdapter
  if (adapter === undefined) return
  const before = Math.floor(claim.at / 1000) * 1000
  const tokens = (await adapter.listSessions(claim.userId))
    .filter(
      (session) =>
        session.token === claim.token || new Date(session.createdAt as string).getTime() < before
    )
    .map((session) => session.token)
  if (tokens.length > 0) await adapter.deleteSessions(tokens)
}

/**
 * After an account write: when it kept a guest account (the claim this
 * account won), end the guest's sessions of the account (the sign-up opens
 * its own after the write) and record the
 * upgrade as the account's own act. `false` when the write was not an upgrade.
 */
export const settleGuestUpgrade = async (
  userId: string,
  ctx: unknown,
  upgrades: GuestUpgrades,
  policies: Pick<AuthHookPolicies, 'recordGuestAccountUpgrade'>
): Promise<boolean> => {
  const won = [...upgrades].find(([, held]) => held.userId === userId && held.won)
  if (won === undefined) return false
  upgrades.delete(won[0])
  try {
    await endGuestSessions(ctx, won[1])
  } catch (error) {
    // The upgrade stands; the session it replaced is judged by the session
    // limits like any other and expires on its own.
    logError('Ending the guest sessions after an upgrade failed', error)
  }
  await policies.recordGuestAccountUpgrade(userId)
  return true
}
