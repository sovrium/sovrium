/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { WRITE_NOT_TAKEN_MESSAGE } from '@/infrastructure/database/sql/own-write-admission'
import type { ForeignWritesShape } from '@/application/ports/services/foreign-writes'
import type { MiddlewareHandler } from 'hono'

/**
 * A request that may write waits for its server to be known.
 *
 * A server that shares its PostgreSQL database with others takes a write only
 * while the others know it is there (`cache/server-presence.ts`). The rule
 * itself is held where every statement leaves for the database
 * (`database/sql/own-write-admission.ts`); this is its early form for a
 * request: one that may write WAITS here, before it has opened anything, for
 * under a second after the server's start or a quiet spell, and is then
 * handled as any other. A read is never held. While the server is speaking
 * the check answers at once and costs no statement.
 *
 * A request of the sign-in routes is not held: what they write is the sign-in
 * library's own tables, which no kept answer reads, and anything else such a
 * request came to write is asked where it leaves.
 *
 * Should the server be unable to say it is there for the whole of the longest
 * wait (its database does not answer in time), the request is refused with
 * `503` and a `Retry-After`.
 */

/** The methods that only read: never held. */
const READS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Whether a request with `method` may write, and so waits for the server to be known. */
export const mayWrite = (method: string): boolean => !READS.has(method.toUpperCase())

/** Where the sign-in library's routes are mounted. */
const SIGN_IN_ROUTES = '/api/auth/'

/** Whether a request to `path` is held here: every one but the sign-in routes'. */
export const isHeldPath = (path: string): boolean => !path.startsWith(SIGN_IN_ROUTES)

/** Hold a request that may write until `foreignWrites` admits it. */
export const writeAdmissionMiddleware =
  (foreignWrites: Pick<ForeignWritesShape, 'admitWrite'>): MiddlewareHandler =>
  async (c, next) => {
    if (!mayWrite(c.req.method) || !isHeldPath(c.req.path)) return next()
    // effect-run: the admission never fails and needs no service; it runs ahead of every route.
    const admitted = await Effect.runPromise(foreignWrites.admitWrite)
    if (admitted) return next()
    c.header('Retry-After', '1')
    return c.json(
      { success: false, code: 'SERVICE_UNAVAILABLE', message: WRITE_NOT_TAKEN_MESSAGE },
      503
    )
  }
