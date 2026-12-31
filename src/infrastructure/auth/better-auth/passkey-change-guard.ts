/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who may add or remove a passkey of her own account in an app that requires
 * one of its administrators (`auth.passkeys.requireForAdmin`).
 *
 * An administrator who holds a passkey adds another, or removes one, from a
 * session a passkey opened (or the desktop app's own); any other session of
 * hers is told to sign in with her passkey. One who holds none adds her first
 * from the session she has. Members, and every account of an app that does not
 * require it, are left to the library's own endpoints.
 *
 * It is asked twice:
 *
 * - {@link applyPasskeyChangeGuard}, before the endpoint: the refusal a person
 *   meets, on the start of a registration, its end and a removal.
 * - {@link withFirstPasskeyOnly}, at the write itself, for a registration the
 *   guard let through because she held none. She may hold one by then: another
 *   browser of hers registered in between. The first passkey of an account is
 *   therefore written under a primary key made from the account id and the
 *   server's auth secret, so that of several registrations ending together the
 *   database keeps one, whichever engine it is, and the others are refused as
 *   the guard refuses. Nobody can make that key from an account id alone.
 */

import { createHmac } from 'node:crypto'
import { defineRequestState, hasRequestState } from '@better-auth/core/context'
import { APIError, getSessionFromCtx } from 'better-auth/api'
import {
  adminPlaneNeedsPasskey,
  administratorHeldForPasskey,
} from '@/domain/models/app/auth/passkeys-service'
import type { buildAuthDatabaseAdapter } from './auth-drizzle-adapter'
import type { AuthMiddlewareCtx } from './hook-context'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'

type AuthAdapterFactory = ReturnType<typeof buildAuthDatabaseAdapter>

/** The endpoint that stores the passkey a device made. */
const STORE_PATH = '/passkey/verify-registration'

/** The passkey plugin's routes that add a passkey, first and last step, or remove one. */
const CHANGE_PATHS: ReadonlySet<string> = new Set([
  '/passkey/generate-register-options',
  STORE_PATH,
  '/passkey/delete-passkey',
])

/** What both checks read of the library's adapter. */
interface PasskeyReads {
  readonly findMany: (query: {
    readonly model: string
    readonly where: { field: string; value: string }[]
    readonly limit: number
  }) => Promise<readonly unknown[]>
}

const holdsPasskey = async (reads: PasskeyReads, userId: string): Promise<boolean> => {
  const held = await reads.findMany({
    model: 'passkey',
    where: [{ field: 'userId', value: userId }],
    limit: 1,
  })
  return held.length > 0
}

/**
 * A 403 with its reason, not the 404 an unauthorised caller gets: the caller is
 * the account's own signed-in owner, so a 404 would only hide what to do.
 */
const passkeySessionRequired = (): APIError =>
  APIError.from('FORBIDDEN', {
    message: 'Sign in with your passkey to add or remove a passkey',
    code: 'PASSKEY_SESSION_REQUIRED',
  })

/** A first passkey still to be stored: whose, and under which primary key. */
interface FirstPasskey {
  readonly userId: string
  readonly id: string
}

/** The account whose first passkey alone this request may store; none for any other request. */
const firstPasskeyOf = defineRequestState<{ readonly first?: FirstPasskey }>(() => ({}))

/**
 * Refuse the start of a registration, its end and a removal to a held
 * administrator who already has a passkey, judged on the account's role and
 * passkeys as stored now. A request with no session is left to the endpoint.
 */
export async function applyPasskeyChangeGuard(
  ctx: AuthMiddlewareCtx,
  app: AdminRoleResolvable & { readonly auth?: object }
): Promise<void> {
  if (!CHANGE_PATHS.has(ctx.path) || !adminPlaneNeedsPasskey(app, undefined)) return
  const session = await getSessionFromCtx(ctx, { disableRefresh: true })
  if (!session) return
  const userId = session.user.id
  const account = await ctx.context.internalAdapter.findUserById(userId)
  const role = (account as { readonly role?: unknown } | null)?.role
  const { signInMethod } = session.session as { readonly signInMethod?: string | null }
  if (!administratorHeldForPasskey({ role, signInMethod }, app)) return
  if (await holdsPasskey(ctx.context.adapter, userId)) throw passkeySessionRequired()
  if (ctx.path === STORE_PATH) {
    await firstPasskeyOf.set({ first: { userId, id: firstPasskeyId(userId, ctx.context.secret) } })
  }
}

interface CreateQuery {
  readonly model?: string
  readonly data?: Readonly<Record<string, unknown>>
}

type Create = (query: unknown) => Promise<unknown>

/**
 * The primary key of the first passkey a held administrator stores: one per
 * account, and keyed by the server's secret, since the passkey routes answer a
 * stored key and an unknown one differently.
 */
export const firstPasskeyId = (userId: string, secret: string): string =>
  createHmac('sha256', secret).update(`first-passkey:${userId}`).digest('hex')

/** Store the `first` passkey of an account, or refuse when she holds one by now. */
const storeFirstPasskey = async (
  input: { readonly create: Create; readonly reads: PasskeyReads; readonly first: FirstPasskey },
  query: CreateQuery
): Promise<unknown> => {
  const { create, reads, first } = input
  const { userId } = first
  if (await holdsPasskey(reads, userId)) throw passkeySessionRequired()
  try {
    const data = { ...query.data, id: first.id }
    return await create({ ...query, data, forceAllowId: true })
  } catch (error) {
    // The one that ended a moment earlier took the key: this one is no longer her first.
    if (await holdsPasskey(reads, userId)) throw passkeySessionRequired()
    throw error
  }
}

/**
 * `adapter` with the passkey write of a held administrator's first registration
 * going through {@link storeFirstPasskey}. Every other call passes untouched. A
 * transaction's adapter is wrapped the same way; what an account holds is always
 * read outside it (`reads`), where a refused write leaves the read possible.
 */
const firstPasskeyOnly = <A extends object>(adapter: A, reads: PasskeyReads): A =>
  new Proxy(adapter, {
    get(target, property, receiver): unknown {
      const value: unknown = Reflect.get(target, property, receiver)
      if (typeof value !== 'function') return value
      if (property === 'transaction') {
        const transaction = value as (cb: (trx: object) => unknown) => unknown
        return (cb: (trx: object) => unknown): unknown =>
          transaction.apply(target, [(trx: object) => cb(firstPasskeyOnly(trx, reads))])
      }
      if (property !== 'create') return value
      const create: Create = (query) => (value as Create).apply(target, [query])
      return async (query: CreateQuery): Promise<unknown> => {
        if (query.model !== 'passkey' || !(await hasRequestState())) return create(query)
        const { first } = await firstPasskeyOf.get()
        return first === undefined || query.data?.['userId'] !== first.userId
          ? create(query)
          : storeFirstPasskey({ create, reads, first }, query)
      }
    },
  })

/** The adapter factory, every adapter it builds keeping a held administrator to one first passkey. */
export const withFirstPasskeyOnly =
  (factory: AuthAdapterFactory): AuthAdapterFactory =>
  (options) => {
    const adapter = factory(options)
    return firstPasskeyOnly(adapter, adapter)
  }
