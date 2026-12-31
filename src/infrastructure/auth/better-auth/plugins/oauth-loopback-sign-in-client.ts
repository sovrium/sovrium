/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A sign-in client registered on a loopback `http` address returns there, and
 * only there.
 *
 * `registerOAuthClient` stores its clients as `web` (they are confidential
 * server apps that skip consent), and the provider refuses `http` to a `web`
 * client before it compares addresses. The provider's two ways around that
 * are both wrong here: its global insecure-redirect option would open the
 * dynamic registration of `web` clients to loopback too, and a `native` client
 * may vary the loopback port, which a client skipping consent must not.
 *
 * So, while a request that can issue a code is answered, and only for it, the
 * provider reads such a client as `native` when, and only when:
 *
 * - the client carries the engine's registration mark (`isSignInClientRow`),
 *   which no client an MCP host registers for itself can carry;
 * - the address the request names is a loopback `http` address written
 *   exactly as it parses (`isSignInClientLoopbackAddress`);
 * - that address equals, character for character, one the client registered.
 *
 * The client is then read with that one address alone, so the provider's
 * loopback port matching has nothing else to match. Any other request reads
 * the client as stored, `web`, and the provider refuses `http`. The token
 * endpoint needs nothing: it compares the address bound to the code exactly.
 * Nothing is written.
 */

import { createAuthMiddleware } from 'better-auth/api'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  isSignInClientLoopbackAddress,
  isSignInClientRow,
} from '@/domain/models/app/automations/actions/auth/oauth-client-validation'
import type { BetterAuthPlugin } from 'better-auth'

/** The Better Auth `before`-hook context (same derivation as the other guards'). */
type HookCtx = Parameters<typeof createAuthMiddleware>[0] extends (ctx: infer C) => unknown
  ? C
  : never

/** The provider's model name for an OAuth client row. */
const CLIENT_MODEL = 'oauthClient'

/** A stored list of addresses, whether the adapter parsed it or not. */
const addressesOf = (value: unknown): readonly unknown[] => {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return []
  const parsed = parseJsonText(value)
  return Array.isArray(parsed) ? parsed : []
}

/**
 * A stored client row read as a loopback client of `requested` alone, when the
 * rule above admits it; any other value unchanged.
 *
 * @param requested - the return address the request names
 * @returns the row mapper
 */
export const admittingLoopbackAddress =
  (requested: string) =>
  (row: unknown): unknown => {
    if (row === null || typeof row !== 'object') return row
    const stored = row as Readonly<Record<string, unknown>>
    if (!isSignInClientLoopbackAddress(requested) || !isSignInClientRow(stored)) return row
    if (!addressesOf(stored['redirectUris']).includes(requested)) return row
    return { ...stored, applicationType: 'native', redirectUris: [requested] }
  }

/** The model an adapter call names. */
const modelOf = (input: unknown): unknown =>
  input !== null && typeof input === 'object'
    ? (input as { readonly model?: unknown }).model
    : undefined

/**
 * The adapter, reading client rows through {@link admittingLoopbackAddress}.
 * Only the request's own context holds it: the shared adapter is not touched.
 *
 * @param adapter - the request's database adapter
 * @param requested - the return address the request names
 * @returns the wrapped adapter
 */
export const adapterAdmittingLoopbackAddress = <A extends object>(
  adapter: A,
  requested: string
): A => {
  const admit = admittingLoopbackAddress(requested)
  return new Proxy(adapter, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver)
      if (typeof value !== 'function') return value
      const method = value as (...args: ReadonlyArray<unknown>) => unknown
      if (property === 'findOne') {
        return async (...args: ReadonlyArray<unknown>) => {
          const row = await method.apply(target, [...args])
          return modelOf(args[0]) === CLIENT_MODEL ? admit(row) : row
        }
      }
      if (property === 'findMany') {
        return async (...args: ReadonlyArray<unknown>) => {
          const rows = await method.apply(target, [...args])
          return modelOf(args[0]) === CLIENT_MODEL && Array.isArray(rows) ? rows.map(admit) : rows
        }
      }
      if (property === 'transaction') {
        return (callback: (trx: object) => unknown, ...rest: ReadonlyArray<unknown>) =>
          method.apply(target, [
            (trx: object) => callback(adapterAdmittingLoopbackAddress(trx, requested)),
            ...rest,
          ])
      }
      return method.bind(target)
    },
  })
}

/**
 * The return address a request that can issue a code names, read where the
 * provider reads it: at the authorization endpoint, the query (the form body
 * of a `POST`); anywhere else (sign-in, continue, consent), the signed
 * authorization query, which the provider verifies before using it. An
 * address given twice, or not as one string, is no address: the client is
 * then read as stored.
 *
 * @param ctx - the request
 * @returns the address, or `undefined`
 */
export const requestedReturnAddress = (ctx: {
  readonly path?: string
  readonly method?: string
  readonly query?: unknown
  readonly body?: unknown
}): string | undefined => {
  if (ctx.path === '/oauth2/authorize') {
    const source = ctx.method === 'POST' ? ctx.body : ctx.query
    const value = (source as { readonly redirect_uri?: unknown } | undefined)?.redirect_uri
    return typeof value === 'string' ? value : undefined
  }
  const signed = (ctx.body as { readonly oauth_query?: unknown } | undefined)?.oauth_query
  if (typeof signed !== 'string') return undefined
  const values = new URLSearchParams(signed).getAll('redirect_uri')
  return values.length === 1 ? values[0] : undefined
}

/** The plugin applying the rule above before the provider runs. */
export const buildOauthLoopbackSignInClientPlugin = (): BetterAuthPlugin => ({
  id: 'sovrium-oauth-loopback-sign-in-client',
  hooks: {
    before: [
      {
        matcher: (ctx) => {
          const requested = requestedReturnAddress(ctx)
          return requested !== undefined && isSignInClientLoopbackAddress(requested)
        },
        handler: createAuthMiddleware(async (ctx: HookCtx) => {
          const requested = requestedReturnAddress(ctx)
          if (requested === undefined) return
          ctx.context.adapter = adapterAdmittingLoopbackAddress(ctx.context.adapter, requested)
        }),
      },
    ],
  },
})
