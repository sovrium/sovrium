/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, Effect, Option } from 'effect'
import type { UserSession } from '@/application/ports/contracts/user-session'

/**
 * The identity stamp: who a reader is, resolved once and still revoked on her
 * very next request.
 *
 * Knowing who sent a request costs the session, her account, her role, her
 * groups, her assignments, her email and her attributes. Those facts change
 * only through writes to a few tables (her account, the groups and their
 * members, the assignments, her sessions), and the database moves one counter,
 * the stamp, on every such write, whoever makes it: the engine, an automation,
 * an operator's SQL client. A request that carries a session already proven
 * under the stamp it reads now is answered from what was learned then, for one
 * statement: the session, her account's ban, and the stamp, read together.
 *
 * What changes with time and not with a write is read live on every request:
 * the session's expiry, the ban and its end date, and the session row itself.
 * Anything this port cannot vouch for answers `undefined`, and the caller asks
 * the auth library, as it did before the stamp existed.
 */

/** The session-and-stamp read failed: the caller takes the auth library's road. */
export class IdentityStampReadError extends Data.TaggedError('IdentityStampReadError')<{
  readonly cause: unknown
}> {}

/** Her account as a page draws her, read live in the statement that reads the stamp. */
export interface StampedAccount {
  readonly name: string
  readonly email: string
  readonly emailVerified: boolean
  readonly language: string | null
  readonly notifyAutomationAlerts: boolean
  readonly notifyWeeklyDigest: boolean
  readonly twoFactorEnabled: boolean | null
  /** Whether it is a guest account, made by the anonymous sign-in. */
  readonly isAnonymous: boolean
}

/** A session read with the stamp, in the one statement a remembered reader costs. */
export interface StampedSession {
  /** The session row, as the auth library answers it. */
  readonly session: UserSession
  /** Her account's ban, read live: a ban in force refuses the request. */
  readonly banned: boolean | null
  readonly banExpires: Date | null
  /**
   * Her stored role, read in the same statement as the stamp. A memory started
   * from this read knows her role without reading it again: the value can be
   * no older than the stamp it is remembered under.
   */
  readonly role: string | null
  /** Her account, read in the same statement: never older than the stamp beside it. */
  readonly account: StampedAccount
  /**
   * Her groups' names, read in the same statement as the stamp. A memory
   * started from this read knows them without reading them again. Absent when
   * the read was asked for a cookie whose memory was expected to stand and the
   * stamp was the one it was learned under: that memory answers them.
   */
  readonly groups?: readonly string[]
  /** The stamp, read in the same statement as the session. */
  readonly stamp: number
}

/**
 * A fact about the caller that may be remembered under the stamp. Every kind
 * names a read of one of the tables the stamp's triggers watch: the census in
 * `identity-stamp-coverage.test.ts` runs each one and holds the tables it
 * touched equal to the triggered tables.
 */
export const CALLER_FACT_KINDS = [
  'role',
  'groups',
  'accessRoles',
  'email',
  'attributes',
  'assignments',
  'organization',
] as const

export type CallerFactKind = (typeof CALLER_FACT_KINDS)[number]

/** The kinds read for a scope: her assignments in one, her standing in the organisation she chose. */
type ScopedFactKind = 'assignments' | 'organization'

/** One fact: its kind, and for a scoped kind the scope it was read for. */
export type CallerFact =
  | { readonly kind: Exclude<CallerFactKind, ScopedFactKind> }
  | { readonly kind: ScopedFactKind; readonly scope: string }

/** The facts remembered for one request's caller. */
export interface CallerFacts {
  /**
   * `read` answered from memory when `userId` is this request's caller and the
   * fact was learned under the stamp; otherwise run, and its success kept.
   * A failure is never kept.
   */
  readonly remember: <A, E, R>(
    fact: CallerFact,
    userId: string,
    read: Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E, R>
}

/** When the auth library would refresh a session: past `expiresAt - expiresIn + updateAge`. */
export interface SessionRefreshWindow {
  readonly expiresInSeconds: number
  readonly updateAgeSeconds: number
  /** `false` when the request carries the library's "don't remember me" cookie, which it never refreshes. */
  readonly refreshes: boolean
}

export class IdentityStamp extends Context.Service<
  IdentityStamp,
  {
    /**
     * Whether this app's sessions may be answered from memory at all. `false`
     * when the app limits its sessions (idle, absolute, one per account, a
     * provider's session length): those are judged where the auth library
     * reads a session, so every request goes there.
     */
    readonly remembers: boolean
    /**
     * The session holding `token`, her ban and the stamp, in one statement;
     * `undefined` when none stands. With the `credential` it was sent as, her
     * groups are left unread when a memory of it is expected to stand.
     */
    readonly readSession: (
      token: string,
      credential?: string
    ) => Effect.Effect<StampedSession | undefined, IdentityStampReadError>
    /**
     * The facts remembered for the `credential` (the session cookie the auth
     * library proved), when they still stand for `read`: the same session and
     * account, the same stamp, within the memory ceiling, the session neither
     * expired nor due for its refresh. `undefined` otherwise.
     */
    readonly recall: (
      credential: string,
      read: StampedSession,
      window: SessionRefreshWindow
    ) => Effect.Effect<CallerFacts | undefined>
    /**
     * Start remembering for `credential`, once the auth library proved it for
     * `read`'s session. The memory starts knowing her role and her groups, read
     * with the stamp, so a first request costs no more statements than it did
     * before the stamp.
     */
    readonly remember: (credential: string, read: StampedSession) => Effect.Effect<CallerFacts>
    /**
     * The newest stamp any session read of this server has returned, or
     * `undefined` before the first. It costs no statement: an open live
     * connection compares it with the stamp it judged its reader under, and
     * judges again only once it moved. Every signed-in request reads the stamp
     * with its session, so a move is known here from the first such request
     * after the write that made it.
     */
    readonly newestStamp: () => number | undefined
  }
>()('IdentityStamp') {}

/** The facts of THIS request's caller, published by the session middleware. */
export class CallerFactsMemo extends Context.Service<CallerFactsMemo, CallerFacts>()(
  'CallerFactsMemo'
) {}

/**
 * `read`, answered from the request's caller memory when the request has one
 * and `userId` is its caller; `read` itself otherwise (a background run, a
 * read about someone else).
 */
export const rememberedForCaller = <A, E, R>(
  fact: CallerFact,
  userId: string,
  read: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  Effect.flatMap(Effect.serviceOption(CallerFactsMemo), (memo) =>
    Option.isSome(memo) ? memo.value.remember(fact, userId, read) : read
  )
