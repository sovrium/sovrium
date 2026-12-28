/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { anonymousStrategyOf } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { isKeySession } from '@/domain/models/app/auth/api-key-scope-service'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { isKeyOfOneOrganization } from '@/presentation/api/middleware/caller-reach'
import { carriesGuestSession } from '@/presentation/api/middleware/guest-route-fence'
import { notFound, requireSession } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import type { MemberActor } from '@/application/use-cases/auth/organization-members'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/** Whether an API key opened the session: it reads records, and manages no organisation. */
export const heldByKey = (c: Context): boolean => isKeySession(getSessionContext(c))

/**
 * A handler of what is about the person asking rather than one of her
 * organisations: the copy of her data, the programs she connected. To a key
 * naming one organisation it answers the 404 of an address nobody serves, before
 * anything the request sends is read. The answer is the same when she belongs to
 * that one alone, so it does not tell how many she has.
 */
export const aboutHerself =
  (handle: (c: Context) => Promise<Response> | Response) =>
  async (c: Context): Promise<Response> =>
    (await runDomainPromise(c, isKeyOfOneOrganization(c))) ? notFound(c) : handle(c)

/**
 * The person signed in to a page made for one who reads and presses. The holder
 * of an API key is a visitor there, whatever the key names.
 */
export const personOnPage = (session: SessionInfo | undefined): SessionInfo | undefined =>
  session?.byKey === true ? undefined : session

/** What tells a guest from a person: the app, and the reader of a request's session. */
interface PageDoor {
  readonly app: App
  readonly authInstance: Parameters<typeof carriesGuestSession>[0]
}

/**
 * The account of the person at an engine page, or answering one: nobody for a
 * visitor, for a guest account and for the holder of an API key, which hands
 * out no other. The guest is looked for only in an app that admits some.
 */
export const accountAtPage = async (
  c: Context,
  { app, authInstance }: PageDoor
): Promise<string | undefined> => {
  const session = getSessionContext(c)
  if (session === undefined || heldByKey(c)) return undefined
  const guest =
    anonymousStrategyOf(app) !== undefined &&
    (await carriesGuestSession(authInstance, c.req.raw.headers))
  return guest ? undefined : session.userId
}

/** The person asking, or the answer that replaces her request. */
export type SignedInPerson =
  | { readonly ok: true; readonly session: MemberActor }
  | { readonly ok: false; readonly response: Response }

/**
 * Somebody signed in, for an act on an organisation: 401 to a visitor, and to
 * an API key the 404 of an act nobody serves it, whatever its holder may do.
 */
export const requirePerson = (c: Context): SignedInPerson => {
  const auth = requireSession(c)
  if (!auth.ok) return auth
  if (heldByKey(c)) return { ok: false, response: notFound(c) }
  const signInMethod = getSessionContext(c)?.signInMethod
  return { ok: true, session: { userId: auth.session.userId, signInMethod } }
}
