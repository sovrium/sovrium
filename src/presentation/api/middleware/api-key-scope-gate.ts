/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a key's scope narrows on every route that takes its session from
 * `authMiddleware` (the data API, files, automations, forms, AI, account and
 * admin routes alike), so a route added later is narrowed with no line of its
 * own. The scope rides on the session the key stands for (`apiKeyScope`, put
 * there by the API-key plugin's session hook).
 *
 *  - **Outside its surfaces** a key opens no session: the request goes on as
 *    one presenting an unknown key, so it answers what an unknown key answers
 *    (401 where a sign-in is needed). The key's own session read and its
 *    self-revocation are Better Auth's routes, which this never reaches, so
 *    every key keeps both.
 *  - **A read key** is refused every request that changes something, decided by
 *    what the request does rather than by which route answers it
 *    (`isReadOnlyRequest`): the answer is the 404 a reader whose role cannot
 *    write gets on the records API, and nothing runs.
 *  - **A key limited to some records or automations** is held to them
 *    (`key-limits-gate.ts`).
 */

import { markApiTimingCaller } from '@/application/ports/contracts/api-timing-caller'
import {
  isReadOnlyRequest,
  sessionAdmitsSurface,
} from '@/domain/models/app/auth/api-key-scope-service'
import { drawnOrganizationRefusal } from '@/presentation/api/auth/drawn-organization-gate'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { keyLimitsRefusal } from './key-limits-gate'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { Context, MiddlewareHandler, Next } from 'hono'

/** The refusal a read key's change earns, or `undefined` when the request may go on. */
const readKeyChangeRefusal = (
  c: Context,
  session: UserSession | undefined
): Response | undefined => {
  if (session?.apiKeyScope?.access !== 'read') return undefined
  if (isReadOnlyRequest(c.req.method, c.req.path)) return undefined
  return notFound(c, 'Resource not found')
}

/**
 * `middleware` (the session extraction), narrowed by the scope of the key the
 * session stands for: once the session is read, a key that does not work here
 * drops it, and a read key's change is answered before the handler runs. So is
 * what a page drawn in another customer organisation sends
 * (`auth/drawn-organization-gate.ts`).
 */
export const withKeyScope =
  (middleware: (c: Context, next: Next) => Promise<void>): MiddlewareHandler =>
  async (c, next) => {
    const refused: { response?: Response } = {}
    await middleware(c, async () => {
      const session = getSessionContext(c)
      if (!sessionAdmitsSurface(session, 'api')) {
        c.set('session', undefined)
        markApiTimingCaller(c, false)
      }
      const admitted = getSessionContext(c)
      refused.response =
        readKeyChangeRefusal(c, admitted) ??
        (await keyLimitsRefusal(c, admitted)) ??
        (await drawnOrganizationRefusal(c, admitted))
      if (refused.response === undefined) await next()
    })
    return refused.response
  }
