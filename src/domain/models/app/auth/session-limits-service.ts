/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `auth.sessions` read as numbers, and the ONE judgement of whether a stored
 * session has ended under them. Every road that reads a session judges it
 * here: the auth library's session read (pages, the records API,
 * `get-session`, MCP, the account gate) and an open realtime connection.
 *
 *  - Idle: ended when its last recorded use (`updatedAt`) is older than
 *    `idleTimeout`. Use is recorded at most once a minute
 *    ({@link USE_RECORD_INTERVAL_SECONDS}), so a session can outlive its idle
 *    timeout by up to a minute.
 *  - Absolute: ended `absoluteTimeout` after it was opened (`createdAt`),
 *    however much it is used. A session opened through a single sign-on
 *    provider with a `sessionLength` ends that long after it was opened, or at
 *    the app's absolute timeout if that comes first: the session records the
 *    provider it came through (`signInMethod`, {@link ssoSignInMethod}), and
 *    only such a session is shortened.
 *  - One per account (`single`): ended when the account holds a session opened
 *    after it. An administrator's impersonation and the desktop app's own
 *    session are outside this rule both ways: neither ends the person's other
 *    sessions nor is ended by them ({@link outsideOneSessionRule}).
 *
 * Without `auth.sessions`, nothing ends a session here: it lives as it always
 * has.
 */

import { DESKTOP_SIGN_IN_METHOD } from './passkeys-service'
import { ssoProvidersOn, type SsoProviderSettings } from './sso/sso-service'

/** How often, at most, a session's use is recorded: its row's `updatedAt`. */
export const USE_RECORD_INTERVAL_SECONDS = 60

/** The limits, in milliseconds; each absent when the app does not set it. */
export interface SessionLimits {
  readonly idleMs?: number
  readonly absoluteMs?: number
  readonly single: boolean
  /** Each single sign-on provider's `sessionLength`, by provider id; absent when none sets one. */
  readonly providerMs?: Readonly<Record<string, number>>
  /**
   * The identity providers that are on, by id, when the limits were read with
   * the resolved environment: a session opened through any other has ended.
   */
  readonly ssoProvidersOn?: readonly string[]
}

/** The `signInMethod` a session opened by a provider's callback records, before the provider id. */
export const SSO_SIGN_IN_METHOD_PREFIX = 'sso:'

/** The `signInMethod` of a session opened through the single sign-on provider `providerId`. */
export const ssoSignInMethod = (providerId: string): string =>
  `${SSO_SIGN_IN_METHOD_PREFIX}${providerId}`

/** The provider a session was opened through, read from its own record; `undefined` for any other way in. */
export const ssoProviderOfSession = (
  session: Pick<LimitedSession, 'signInMethod'>
): string | undefined => {
  const method = session.signInMethod
  return typeof method === 'string' && method.startsWith(SSO_SIGN_IN_METHOD_PREFIX)
    ? method.slice(SSO_SIGN_IN_METHOD_PREFIX.length)
    : undefined
}

/** A stored session, as far as the limits read it. */
export interface LimitedSession {
  readonly createdAt: Date | string | number
  readonly updatedAt: Date | string | number
  readonly impersonatedBy?: string | null | undefined
  /** How the session was opened: `sso:<provider id>` through a single sign-on provider. */
  readonly signInMethod?: string | null | undefined
}

const UNIT_MS: Readonly<Record<string, number>> = { m: 60_000, h: 3_600_000, d: 86_400_000 }

/** Milliseconds of a duration like `30m`, `12h` or `7d`; `undefined` for anything else. */
export const durationToMs = (value: string | undefined): number | undefined => {
  if (value === undefined || !/^[1-9]\d*[mhd]$/.test(value)) return undefined
  return Number(value.slice(0, -1)) * (UNIT_MS[value.slice(-1)] ?? Number.NaN)
}

/** Each provider's `sessionLength` in milliseconds, by provider id; `undefined` when none sets one. */
const providerLengthsOf = (
  providers: readonly { readonly id: string; readonly sessionLength?: string | undefined }[]
): Readonly<Record<string, number>> | undefined => {
  const lengths = providers.flatMap((provider) => {
    const ms = durationToMs(provider.sessionLength)
    return ms === undefined ? [] : [[provider.id, ms] as const]
  })
  return lengths.length === 0 ? undefined : Object.fromEntries(lengths)
}

/** The app's session settings, as {@link sessionLimitsOf} reads them. */
interface SessionsSettings {
  readonly sessions?:
    | {
        readonly idleTimeout?: string | undefined
        readonly absoluteTimeout?: string | undefined
        readonly single?: boolean | undefined
      }
    | undefined
  readonly sso?:
    readonly (SsoProviderSettings & { readonly sessionLength?: string | undefined })[] | undefined
}

/**
 * The app's session limits, or `undefined` when it sets none. Given the
 * resolved `$env.` values (`envLookup`), the limits also name the identity
 * providers that are on, and are then always returned: a session opened
 * through a provider that is not on any more (renamed, removed, or off) has
 * ended, whatever else the app sets. Every road that judges a session passes
 * the environment; a caller reading only a setting (the idle timeout, `single`)
 * passes `undefined` on purpose. The census in `session-limits-callers.test.ts`
 * holds every call to one of the two.
 */
export const sessionLimitsOf = (
  auth: SessionsSettings | undefined,
  envLookup: Readonly<Record<string, string>> | undefined
): SessionLimits | undefined => {
  const limits = timeLimitsOf(auth)
  if (envLookup === undefined) return limits
  const on = ssoProvidersOn(auth?.sso ?? [], envLookup).map((provider) => provider.id)
  return { ...(limits ?? { single: false }), ssoProvidersOn: on }
}

/** The app's own time and count limits, or `undefined` when it sets none. */
const timeLimitsOf = (auth: SessionsSettings | undefined): SessionLimits | undefined => {
  const sessions = auth?.sessions
  const read = {
    idleMs: durationToMs(sessions?.idleTimeout),
    absoluteMs: durationToMs(sessions?.absoluteTimeout),
    providerMs: providerLengthsOf(auth?.sso ?? []),
  }
  const single = sessions?.single === true
  const set = Object.entries(read).filter(([, value]) => value !== undefined)
  if (set.length === 0 && !single) return undefined
  return { ...(Object.fromEntries(set) as Omit<SessionLimits, 'single'>), single }
}

/**
 * Whether the session was opened through an identity provider that is not on
 * any more, or at a sign-on end that named none: the provider was its
 * authority, and nothing vouches for it now.
 */
export const providerGone = (
  limits: Pick<SessionLimits, 'ssoProvidersOn'>,
  session: Pick<LimitedSession, 'signInMethod'>
): boolean => {
  const provider = ssoProviderOfSession(session)
  return (
    provider !== undefined &&
    limits.ssoProvidersOn !== undefined &&
    !limits.ssoProvidersOn.includes(provider)
  )
}

/**
 * How long after it was opened the session ends, whatever its use: the
 * shorter of the app's absolute timeout and the `sessionLength` of the
 * provider it was opened through; `undefined` when neither applies.
 */
export const absoluteLimitOf = (
  limits: SessionLimits,
  session: Pick<LimitedSession, 'signInMethod'>
): number | undefined => {
  const provider = ssoProviderOfSession(session)
  const providerLength = provider === undefined ? undefined : limits.providerMs?.[provider]
  const ends = [limits.absoluteMs, providerLength].filter(
    (ms): ms is number => typeof ms === 'number'
  )
  return ends.length === 0 ? undefined : Math.min(...ends)
}

const timeOf = (value: Readonly<Date> | string | number): number =>
  value instanceof Date ? value.getTime() : new Date(value).getTime()

/** Whether the session is an administrator acting as its account. */
export const isImpersonation = (session: Pick<LimitedSession, 'impersonatedBy'>): boolean =>
  typeof session.impersonatedBy === 'string' && session.impersonatedBy !== ''

/**
 * Whether one session per account (`single`) leaves the session out, both
 * ways: an administrator's impersonation, and the desktop app's own session
 * (which signs someone in only in the process that made it). Such a session is
 * never ended by a newer one and never counts as the newer one.
 */
export const outsideOneSessionRule = (
  session: Pick<LimitedSession, 'impersonatedBy' | 'signInMethod'>
): boolean => isImpersonation(session) || session.signInMethod === DESKTOP_SIGN_IN_METHOD

/**
 * Whether the idle or absolute timeout has ended the session at `now`. A
 * timestamp that cannot be read ends it: a limit that cannot be judged holds.
 */
export const sessionTimedOut = (
  limits: SessionLimits,
  session: LimitedSession,
  now: number
): boolean => {
  if (providerGone(limits, session)) return true
  const opened = timeOf(session.createdAt)
  const used = timeOf(session.updatedAt)
  const absoluteMs = absoluteLimitOf(limits, session)
  if (absoluteMs !== undefined && !(now - opened < absoluteMs)) return true
  return limits.idleMs !== undefined && !(now - used < limits.idleMs)
}

/**
 * Whether `single` ends the session because the account holds a session
 * opened after it (`newerOwnSession`). A session {@link outsideOneSessionRule}
 * is never ended so, and the caller counts none such as the newer one.
 */
export const sessionReplaced = (
  limits: SessionLimits,
  session: LimitedSession,
  newerOwnSession: boolean
): boolean => limits.single && !outsideOneSessionRule(session) && newerOwnSession

/**
 * Whether `limits` have ended the session at `now`: a timeout, or, with
 * `single`, a session of its account opened after it that is not outside the
 * rule (`newerOwnSession`, read by the caller in one question that
 * asks exactly that, whatever the number of sessions the account holds). The
 * one judgement every road reads a session through: the auth library's
 * session read, an open connection's change, and the realtime re-check.
 */
export const sessionEnded = (
  limits: SessionLimits,
  session: LimitedSession,
  newerOwnSession: boolean,
  now: number
): boolean =>
  sessionTimedOut(limits, session, now) || sessionReplaced(limits, session, newerOwnSession)
