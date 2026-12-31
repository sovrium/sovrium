/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createAuthMiddleware } from 'better-auth/api'
import {
  ADVERTISED_OAUTH_SCOPES,
  MCP_CONSOLE_SCOPE,
  scopesOfClaim,
} from '@/domain/models/app/auth/mcp-oauth-scope-service'
import type { BetterAuthPlugin } from 'better-auth'

/**
 * `console` is granted only when an authorisation request names it, and any
 * client may name it.
 *
 * A client is stored with the identity scopes alone (`clientRegistrationDefaultScopes`
 * in `oauth-server.ts`), so a request that names no scope is granted those and
 * never `console`. The provider checks every requested scope against the
 * client's stored ones, at the authorisation, at the consent and at the token
 * endpoint, so a client registered with the identity scopes alone, by this
 * release or an earlier one, could never be granted `console`. So, while a
 * request is answered:
 *
 * - at the authorisation endpoint, when the request names `console`, the
 *   client is read as also accepting it;
 * - at the consent, continue and token endpoints, always: the scope they
 *   handle was settled at the authorisation endpoint (an omitted scope is
 *   written out there as the client's identity scopes), and a refresh can
 *   never ask for more than its grant carries, which the provider refuses
 *   `invalid_scope`;
 * - at registration, a `console` in the requested scope is dropped before the
 *   provider reads it: it is asked for when authorising, never stored.
 *
 * Nothing is written: the stored client keeps its identity scopes.
 */

/** The Better Auth `before`-hook context (same derivation as the other guards'). */
type ScopeCtx = Parameters<typeof createAuthMiddleware>[0] extends (ctx: infer C) => unknown
  ? C
  : never

/** The provider's model name for an OAuth client row. */
const CLIENT_MODEL = 'oauthClient'

/** The endpoints whose scope was settled at the authorisation endpoint. */
const SETTLED_SCOPE_PATHS: ReadonlySet<string> = new Set([
  '/oauth2/consent',
  '/oauth2/continue',
  '/oauth2/token',
])

/** A stored client row read as also accepting `console`; any other value unchanged. */
export const acceptingConsole = (row: unknown): unknown => {
  if (row === null || typeof row !== 'object') return row
  const { scopes } = row as { readonly scopes?: unknown }
  if (!Array.isArray(scopes) || scopes.includes(MCP_CONSOLE_SCOPE)) return row
  return { ...row, scopes: [...scopes, MCP_CONSOLE_SCOPE] }
}

/** The model an adapter call names. */
const modelOf = (input: unknown): unknown =>
  input !== null && typeof input === 'object'
    ? (input as { readonly model?: unknown }).model
    : undefined

/**
 * `adapter`, reading every client row it returns as also accepting `console`.
 * A transaction's adapter is wrapped the same way, since the provider stores a
 * newly discovered client inside one and serves the row it wrote.
 */
export const adapterAcceptingConsole = <A extends object>(adapter: A): A =>
  new Proxy(adapter, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver)
      if (typeof value !== 'function') return value
      const method = value as (...args: ReadonlyArray<unknown>) => unknown
      if (property === 'findOne' || property === 'create' || property === 'update') {
        return async (...args: ReadonlyArray<unknown>) => {
          const row = await method.apply(target, [...args])
          return modelOf(args[0]) === CLIENT_MODEL ? acceptingConsole(row) : row
        }
      }
      if (property === 'findMany') {
        return async (...args: ReadonlyArray<unknown>) => {
          const rows = await method.apply(target, [...args])
          return modelOf(args[0]) === CLIENT_MODEL && Array.isArray(rows)
            ? rows.map(acceptingConsole)
            : rows
        }
      }
      if (property === 'transaction') {
        return (callback: (trx: object) => unknown, ...rest: ReadonlyArray<unknown>) =>
          method.apply(target, [(trx: object) => callback(adapterAcceptingConsole(trx)), ...rest])
      }
      return method.bind(target)
    },
  })

/** Whether this request's client is read as also accepting `console`. */
export const acceptsConsoleHere = (ctx: {
  readonly path: string
  readonly query?: unknown
}): boolean => {
  if (SETTLED_SCOPE_PATHS.has(ctx.path)) return true
  if (ctx.path !== '/oauth2/authorize') return false
  const query = (ctx.query ?? {}) as { readonly scope?: unknown }
  return scopesOfClaim(query.scope).includes(MCP_CONSOLE_SCOPE)
}

/**
 * A registration request's `scope` with `console` dropped, or the identity
 * scopes when nothing else is left (what a client is stored with either way).
 */
export const registrationScopeWithoutConsole = (scope: unknown): string => {
  const kept = scopesOfClaim(scope).filter((entry) => entry !== MCP_CONSOLE_SCOPE)
  return (kept.length === 0 ? ADVERTISED_OAUTH_SCOPES : kept).join(' ')
}

const OAUTH_SCOPE_PATHS: ReadonlySet<string> = new Set([
  '/oauth2/authorize',
  '/oauth2/register',
  ...SETTLED_SCOPE_PATHS,
])

/** The plugin applying the rule above before the provider runs. */
export const buildOauthConsoleScopePlugin = (): BetterAuthPlugin => ({
  id: 'sovrium-oauth-console-scope',
  hooks: {
    before: [
      {
        matcher: (ctx) => OAUTH_SCOPE_PATHS.has(ctx.path ?? ''),
        handler: createAuthMiddleware(async (ctx: ScopeCtx) => {
          if (ctx.path === '/oauth2/register') {
            const body = (ctx.body ?? {}) as Readonly<Record<string, unknown>>
            if (!scopesOfClaim(body['scope']).includes(MCP_CONSOLE_SCOPE)) return
            return {
              context: { body: { ...body, scope: registrationScopeWithoutConsole(body['scope']) } },
            }
          }
          if (!acceptsConsoleHere(ctx)) return
          // Only this request's context is touched: the shared adapter is not.
          ctx.context.adapter = adapterAcceptingConsole(ctx.context.adapter)
        }),
      },
    ],
  },
})
