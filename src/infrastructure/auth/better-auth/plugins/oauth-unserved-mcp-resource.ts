/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The MCP resource, refused while the AI tools are not served over HTTP.
 *
 * `mcp()` always names the MCP protected resource, so the discovery documents
 * stay the same whether MCP is on or not, and every client is registered
 * linked to it. With MCP off, or on over stdio, no `/mcp` answers: a client
 * asking for a token for that resource must be sent back `invalid_target`
 * before the consent screen, as for any resource the provider does not serve.
 *
 * The provider refuses a resource whose row is `disabled` wherever it issues
 * (authorize, consent, continue, token), but also at registration, where every
 * client is linked to this resource by default. So the stored row is never
 * changed: on the issuing endpoints only, and only for this request, the
 * provider reads the MCP resource's row as disabled. Registration, discovery
 * and introspection read it as stored.
 */

import { createAuthMiddleware } from 'better-auth/api'
import type { BetterAuthPlugin } from 'better-auth'

/** The Better Auth `before`-hook context (same derivation as the other guards'). */
type HookCtx = Parameters<typeof createAuthMiddleware>[0] extends (ctx: infer C) => unknown
  ? C
  : never

/** The provider's model name for a protected resource row. */
const RESOURCE_MODEL = 'oauthResource'

/** The endpoints that check a requested resource before they issue anything. */
const ISSUING_PATHS: ReadonlySet<string> = new Set([
  '/oauth2/authorize',
  '/oauth2/consent',
  '/oauth2/continue',
  '/oauth2/token',
])

/**
 * A stored resource row read as disabled when it is `identifier`'s; any other
 * value unchanged.
 *
 * @param identifier - the MCP resource identifier
 * @returns the row mapper
 */
export const disablingResource =
  (identifier: string) =>
  (row: unknown): unknown => {
    if (row === null || typeof row !== 'object') return row
    const stored = row as { readonly identifier?: unknown }
    return stored.identifier === identifier ? { ...row, disabled: true } : row
  }

/** The model an adapter call names. */
const modelOf = (input: unknown): unknown =>
  input !== null && typeof input === 'object'
    ? (input as { readonly model?: unknown }).model
    : undefined

/**
 * The adapter, reading `identifier`'s resource row as disabled. Only the
 * request's own context holds it: the shared adapter is not touched.
 *
 * @param adapter - the request's database adapter
 * @param identifier - the MCP resource identifier
 * @returns the wrapped adapter
 */
export const adapterDisablingResource = <A extends object>(adapter: A, identifier: string): A => {
  const disable = disablingResource(identifier)
  return new Proxy(adapter, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver)
      if (typeof value !== 'function') return value
      const method = value as (...args: ReadonlyArray<unknown>) => unknown
      if (property === 'findOne') {
        return async (...args: ReadonlyArray<unknown>) => {
          const row = await method.apply(target, [...args])
          return modelOf(args[0]) === RESOURCE_MODEL ? disable(row) : row
        }
      }
      if (property === 'findMany') {
        return async (...args: ReadonlyArray<unknown>) => {
          const rows = await method.apply(target, [...args])
          return modelOf(args[0]) === RESOURCE_MODEL && Array.isArray(rows)
            ? rows.map(disable)
            : rows
        }
      }
      if (property === 'transaction') {
        return (callback: (trx: object) => unknown, ...rest: ReadonlyArray<unknown>) =>
          method.apply(target, [
            (trx: object) => callback(adapterDisablingResource(trx, identifier)),
            ...rest,
          ])
      }
      return method.bind(target)
    },
  })
}

/**
 * The plugin refusing `identifier` on the issuing endpoints. Composed only
 * while the AI tools are not served over HTTP.
 *
 * @param identifier - the MCP resource identifier the app advertises
 * @returns the plugin
 */
export const buildOauthUnservedMcpResourcePlugin = (identifier: string): BetterAuthPlugin => ({
  id: 'sovrium-oauth-unserved-mcp-resource',
  hooks: {
    before: [
      {
        matcher: (ctx) => ISSUING_PATHS.has(ctx.path ?? ''),
        handler: createAuthMiddleware(async (ctx: HookCtx) => {
          ctx.context.adapter = adapterDisablingResource(ctx.context.adapter, identifier)
        }),
      },
    ],
  },
})
