/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a batch of reads (`POST /api/reads`) is from, handed to each of its
 * reads for that one request.
 *
 * Every read of a batch is the `GET` it names, sent in process with the
 * batch's own headers, so it would resolve the same session and read the same
 * role and groups as its batch and as every other read of it: three statements
 * for the session and two for the role and groups, once per read. The batch
 * resolves its caller once and its reads reuse it:
 *
 * - only on a read the batch itself dispatched: the holder sits on the
 *   handler's `env` under a symbol, which no header, query or body can set;
 * - only for that batch: the holder is made for the batch's request and is
 *   gone with it, never kept for another request or another caller;
 * - only for a read that still carries the batch's credential (a read whose
 *   credential a gate dropped resolves none, as before);
 * - never for the synthetic visitor principal: a batch carrying it resolves
 *   each read's session as before.
 *
 * What is shared are the FACTS (the session, the role, the groups), never a
 * verdict: every read still meets every gate, grant, row rule and field
 * permission of its `GET`.
 *
 * A read that adopts its batch's session also reads its caller's facts from
 * the memory the identity stamp published to the batch, when there is one: the
 * same memory the batch's own programs read, answering only while the batch is
 * being answered, so a batch learns each fact about its caller once whether
 * the batch or one of its reads asks first.
 */

import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { publishCallerFacts, publishReach } from '@/infrastructure/logging/request-effect'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { CallerFacts } from '@/application/ports/services/identity-stamp'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { Context } from 'hono'

/** What a batch knows about its caller, for its own reads. */
export interface BatchedReadCaller {
  /** The session the batch's own request resolved, `undefined` when it resolved none. */
  readonly session: UserSession | undefined
  /** The batch's caller memory, while the batch is being answered; `undefined` without a session. */
  readonly facts: CallerFacts | undefined
  /** Whose records the batch's caller reaches, as the batch's own request resolved it. */
  readonly reach: OrganizationReach | undefined
  /**
   * `read`, made once for the batch under `scope` and `key`, and shared by its
   * reads. A failed reading is not shared: whoever awaited it reads again.
   */
  readonly once: <A>(scope: object, key: string, read: () => Promise<A>) => Promise<A>
}

/** The key, on a batched read's `env`, its batch's caller sits under. */
const BATCHED_READ_CALLER_KEY: unique symbol = Symbol('sovrium.batched-read-caller')

/** The batch's caller, for the `env` its reads are dispatched with. */
export const batchedReadCallerEnv = (
  session: UserSession | undefined,
  facts: CallerFacts | undefined,
  reach: OrganizationReach | undefined
): { readonly [BATCHED_READ_CALLER_KEY]: BatchedReadCaller } => {
  const shared = new WeakMap<object, Map<string, Promise<unknown>>>()
  const once = <A>(scope: object, key: string, read: () => Promise<A>): Promise<A> => {
    const byKey = shared.get(scope) ?? new Map<string, Promise<unknown>>()
    shared.set(scope, byKey)
    const kept = byKey.get(key) as Promise<A> | undefined
    if (kept !== undefined) return kept.catch(read)
    const reading = read()
    byKey.set(key, reading)
    reading.catch(() => byKey.delete(key))
    return reading
  }
  const caller = session?.userId === GUEST_USER_ID ? undefined : session
  return {
    [BATCHED_READ_CALLER_KEY]: {
      session: caller,
      facts: caller === undefined ? undefined : facts,
      reach: caller === undefined ? undefined : reach,
      once,
    },
  }
}

/** The caller of the batch that dispatched this read, or `undefined` for any other request. */
export const batchedReadCallerOf = (env: unknown): BatchedReadCaller | undefined => {
  if (env === null || typeof env !== 'object') return undefined
  return (env as { readonly [BATCHED_READ_CALLER_KEY]?: BatchedReadCaller })[
    BATCHED_READ_CALLER_KEY
  ]
}

/**
 * Give a read its batch's session, when a batch dispatched it and resolved
 * one: `true` when it did, so the caller skips its own lookup. Asked only of a
 * read that still carries a credential (`authMiddleware`): a read whose
 * credential a gate dropped resolves none, as before. The read also reads its
 * caller's facts from the batch's memory, when the batch has one.
 */
export const adoptBatchedReadSession = (c: Context): boolean => {
  const batch = batchedReadCallerOf(c.env)
  if (batch?.session === undefined) return false
  c.set('session', batch.session)
  if (batch.facts !== undefined) publishCallerFacts(c, batch.facts)
  if (batch.reach !== undefined) publishReach(c, batch.reach)
  return true
}
