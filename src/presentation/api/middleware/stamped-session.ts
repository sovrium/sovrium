/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  IdentityStamp,
  type CallerFacts,
  type StampedSession,
} from '@/application/ports/services/identity-stamp'
import { isBanInForce } from '@/domain/models/app/auth/ban-standing-service'
import {
  sessionCredentialIn,
  type SessionCredential,
} from '@/domain/models/app/auth/identity-memo-service'
import { logError } from '@/infrastructure/logging/logger'
import {
  publishCallerFacts,
  publishedDomainContext,
  runDomainPromise,
} from '@/infrastructure/logging/request-effect'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { Context } from 'hono'

/**
 * The session a request carries, resolved through the identity stamp
 * ([internal ref] D8).
 *
 * A request whose session cookie the auth library already proved, under the
 * stamp read with that session now, is answered in ONE statement: the session,
 * her account's ban and the stamp. What was learned about her then (her role,
 * groups, assignments, email, attributes) is published to the request, so the
 * readers answer from it. Every other request asks the auth library, as before,
 * and the cookie it proves starts being remembered.
 *
 * The auth library is asked whenever anything is in doubt: no stamp service, an
 * API key or an `Authorization` header (a key's session is the library's),
 * more than one session cookie, an app that limits its sessions, a session the
 * statement does not find, a session due for its refresh or past its expiry, a
 * single sign-on session, a stamp that moved, a memory older than its ceiling,
 * or the statement failing (logged with its cause, never with the token).
 *
 * On BOTH roads, an account whose ban is in force has no session: the request
 * answers as one carrying none (`401` where a session is required), even when
 * the session row remains, and nothing is written.
 */

/** What the session middleware reads of the auth library's own settings. */
interface AuthLibraryContext {
  readonly authCookies: {
    readonly sessionToken: { readonly name: string }
    readonly dontRememberToken: { readonly name: string }
  }
  readonly sessionConfig: { readonly expiresIn: number; readonly updateAge: number }
}

/** The auth library, as far as reading a request's session goes. */
export interface SessionReader {
  readonly api: {
    readonly getSession: (options: { readonly headers: Headers }) => Promise<unknown>
  }
  readonly $context?: Promise<AuthLibraryContext>
}

/** The auth library's answer, as far as it is read here. */
interface LibraryAnswer {
  readonly session?: UserSession
  readonly user?: {
    readonly id?: unknown
    readonly banned?: unknown
    readonly banExpires?: unknown
  }
}

/** A session read with the stamp, and what is remembered for it when it still stands. */
interface Stamped extends SessionCredential {
  readonly read: StampedSession
  readonly facts: CallerFacts | undefined
}

/** `session`, or none when its account's ban is in force now. */
const unlessBanned = (
  session: UserSession,
  banned: unknown,
  banExpires: unknown
): { readonly session: UserSession } | null =>
  isBanInForce(banned, banExpires, Date.now()) ? null : { session }

/** Whether the request presents a credential the auth library alone resolves. */
const presentsKey = (c: Context): boolean =>
  (c.req.header('authorization') ?? '') !== '' || (c.req.header('x-api-key') ?? '') !== ''

/** Whether the `Cookie` header carries a cookie named `name`. */
const hasCookie = (cookieHeader: string | undefined, name: string): boolean =>
  (cookieHeader ?? '').split(';').some((pair) => pair.split('=')[0]?.trim() === name)

/** {@link readStamped}, before its failures are routed to the auth library. */
const readStampedOrThrow = async (
  c: Context,
  auth: SessionReader
): Promise<Stamped | undefined> => {
  if (presentsKey(c) || publishedDomainContext(c) === undefined || auth.$context === undefined) {
    return undefined
  }
  const library = await auth.$context
  const found = sessionCredentialIn(c.req.header('cookie'), library.authCookies.sessionToken.name)
  if (found === undefined) return undefined
  const window = {
    expiresInSeconds: library.sessionConfig.expiresIn,
    updateAgeSeconds: library.sessionConfig.updateAge,
    // The library refreshes no "don't remember me" session; a forged marker can only
    // postpone a refresh, which the next library read (the memory ceiling) makes.
    refreshes: !hasCookie(c.req.header('cookie'), library.authCookies.dontRememberToken.name),
  }
  const program = Effect.gen(function* () {
    const stamp = yield* IdentityStamp
    if (!stamp.remembers) return undefined
    const read = yield* stamp.readSession(found.token)
    if (read === undefined) return undefined
    const facts = yield* stamp.recall(found.credential, read, window)
    return { ...found, read, facts }
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[AUTH] Identity stamp unreadable; asking the auth library instead', cause)
      )
    ),
    // effect-swallow: the auth library's own session read answers instead, exactly as before the stamp existed.
    Effect.orElseSucceed(() => undefined)
  )
  return runDomainPromise(c, program)
}

/**
 * The cookie's session read with the stamp, or `undefined` when the stamp cannot
 * vouch, the auth library's settings included: anything thrown on the way is
 * logged and answered by the auth library, exactly as before the stamp existed.
 */
const readStamped = async (c: Context, auth: SessionReader): Promise<Stamped | undefined> => {
  try {
    return await readStampedOrThrow(c, auth)
  } catch (error) {
    logError('[AUTH] Identity stamp unreadable; asking the auth library instead', error)
    return undefined
  }
}

/** Whether the auth library's answer proves the very session the stamp was read with. */
const proves = (answer: LibraryAnswer | null, stamped: Stamped): boolean =>
  answer?.session?.token === stamped.token &&
  answer.session.id === stamped.read.session.id &&
  answer.session.userId === stamped.read.session.userId &&
  answer.user?.id === stamped.read.session.userId

/** How each request's published memory is closed once the request has been answered. */
const closers = new WeakMap<Context, () => void>()

/** The memory published to each request while it is being answered ({@link publishedCallerFacts}). */
const published = new WeakMap<Context, CallerFacts>()

/** Requests whose answer an outer middleware is still building ({@link holdCallerFacts}). */
const held = new WeakSet<Context>()

/** Close the memory published to this request, whoever holds it. */
const closeCallerFacts = (c: Context): void => {
  closers.get(c)?.()
  closers.delete(c)
}

/**
 * Close the memory published to this request; its later programs read live.
 * The session middleware calls this once its own `next()` has returned; on a
 * request an outer middleware holds ({@link holdCallerFacts}) the memory stays
 * open until that middleware has built the answer, and it closes it then.
 */
export const releaseCallerFacts = (c: Context): void => {
  if (!held.has(c)) closeCallerFacts(c)
}

/**
 * Close the memory published to this request at once, held or not, and stop
 * handing it on: the request turned down the session the memory was learned
 * for, so it holds none, and its programs read every fact live from here on.
 */
const forgetCallerFacts = (c: Context): void => {
  closeCallerFacts(c)
  published.delete(c)
}

/**
 * Run `answer`, the rest of a request an outer middleware wraps around the
 * session middleware, with the caller's memory open until it ends: what the
 * outer middleware reads about the caller once the route has answered (a write
 * receipt judged for her) comes from the same memory the route read, so one
 * request resolves its caller once. The memory is closed when `answer` ends,
 * however it ends, so nothing run later on the request reads from it.
 */
export const holdCallerFacts = async <A>(c: Context, answer: () => Promise<A>): Promise<A> => {
  held.add(c)
  try {
    return await answer()
  } finally {
    held.delete(c)
    closeCallerFacts(c)
  }
}

/**
 * Publish `facts` to this request only while it is being answered. A program
 * run later on the same request context (a live connection's periodic grant
 * re-check, a stream's later events) reads every fact live: what the stamp
 * vouched for is vouched for at the request, never for a connection's lifetime.
 */
const publishWhileAnswering = (c: Context, facts: CallerFacts): void => {
  // A request the session middleware reads twice (two overlapping mounts) keeps
  // one open memory: the earlier one is closed before the later replaces it.
  closeCallerFacts(c)
  const state = { open: true }
  closers.set(c, () => {
    state.open = false
  })
  const whileOpen: CallerFacts = {
    remember: (fact, userId, read) =>
      Effect.suspend(() => (state.open ? facts.remember(fact, userId, read) : read)),
  }
  published.set(c, whileOpen)
  publishCallerFacts(c, whileOpen)
}

/**
 * The caller memory published to this request, as its own programs read it:
 * it answers only while the request is being answered, and reads live once the
 * request has closed it. `undefined` when the stamp vouched for nothing here.
 * A batch of reads hands it to the reads it dispatches for the same caller
 * (`batched-read-caller.ts`), which run while the batch is being answered.
 */
export const publishedCallerFacts = (c: Context): CallerFacts | undefined => published.get(c)

/**
 * Start remembering the proven cookie's reader, and publish the memory to this
 * request. A failure here costs only the memory: the request keeps the session
 * the auth library proved, and its readers read live.
 */
const rememberProven = async (c: Context, stamped: Stamped): Promise<void> => {
  try {
    const facts = await runDomainPromise(
      c,
      Effect.flatMap(IdentityStamp, (stamp) => stamp.remember(stamped.credential, stamped.read))
    )
    publishWhileAnswering(c, facts)
  } catch (error) {
    logError('[AUTH] Identity stamp could not remember a proven session; reading live', error)
  }
}

/** Start remembering the cookie's reader when the auth library proved the very session the stamp read. */
const rememberIfProven = async (
  c: Context,
  answer: LibraryAnswer,
  stamped: Stamped | undefined
): Promise<void> => {
  if (stamped !== undefined && proves(answer, stamped)) await rememberProven(c, stamped)
}

/**
 * The session this request holds, or none: from the identity stamp when it
 * vouches, from the auth library otherwise. An account banned now holds none.
 */
export const readRequestSession = async (
  c: Context,
  auth: SessionReader
): Promise<{ readonly session: UserSession } | null> => {
  const stamped = await readStamped(c, auth)
  // A memory is published only to a request that holds the session it was
  // learned for: a banned account's request holds none, so it reads live.
  if (stamped?.facts !== undefined) {
    const { read, facts } = stamped
    const standing = unlessBanned(read.session, read.banned, read.banExpires)
    if (standing !== null) publishWhileAnswering(c, facts)
    return standing
  }
  const answer = (await auth.api.getSession({ headers: c.req.raw.headers })) as LibraryAnswer | null
  if (answer?.session === undefined) return null
  const standing = unlessBanned(answer.session, answer.user?.banned, answer.user?.banExpires)
  if (standing !== null) await rememberIfProven(c, answer, stamped)
  return standing
}

/**
 * {@link readRequestSession}, handed to `accept`, which attaches the session to
 * the request or turns it down (a binding that no longer matches the request).
 * A session turned down takes its memory with it: the request holds no session,
 * so nothing remembered about its holder answers it.
 */
export const resolveRequestSession = async (
  c: Context,
  auth: SessionReader,
  accept: (c: Context, result: { readonly session: UserSession } | null) => void
): Promise<void> => {
  const result = await readRequestSession(c, auth)
  accept(c, result)
  if (result !== null && getSessionContext(c) !== result.session) forgetCallerFacts(c)
}
