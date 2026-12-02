/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A key's scope and the trace of a dead key, as hooks on the API-key plugin's
 * own routes (`api-key.ts` composes them).
 *
 * SCOPE. `POST /api-key/create` takes an optional `scope` (`apiKeyScopeSchema`):
 * what the key may do (`read` or `full`) and where it works (`api`, `mcp`).
 * The plugin's own body schema does not know the member and strips it, so it is
 * read from the request body as it arrived, refused with 400 before any key
 * exists when the contract does not know it, and written to the key's `scope`
 * column once the key exists. That column is a field Sovrium adds to the
 * plugin's schema with `input: false`: no route of the plugin takes it from a
 * request, so neither `metadata` nor `/api-key/update` can reach it, and the
 * scope a key was minted with is the one it keeps. The create, get, update and
 * list answers show it with its defaults written out. The device flow mints
 * through the server path with no scope, so its keys carry the full scope.
 *
 * TRACE. Before any key route runs (each of them sweeps expired keys away) the
 * expired keys are traced (`api-key-tombstones.ts`), and a revocation is traced
 * before its row goes. `GET /api-key/list?includeRevoked=true` adds the
 * owner's traces as `revokedApiKeys`; without the parameter the answer is the
 * plugin's own, unchanged.
 */

import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import {
  decodeRequestedApiKeyScope,
  encodeStoredApiKeyScope,
  parseStoredApiKeyScope,
} from '@/domain/models/app/auth/api-key-scope-service'
import { endpointSucceeded, sessionUserId } from '@/infrastructure/auth/better-auth/hook-context'
import { logError } from '@/infrastructure/logging/logger'
import { devTimelineCreatedAt } from '@/infrastructure/process/server-boot-instant'
import {
  listTombstones,
  traceExpiredKeys,
  traceRevokedKey,
  untraceLiveKey,
} from '../api-key-tombstones'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** The field Sovrium adds to the plugin's `apikey` model: server-only, never taken from a request. */
export const API_KEY_SCOPE_FIELD = {
  scope: { type: 'string', required: false, input: false },
} as const

const KEY_ROUTE_PREFIX = '/api-key/'
const CREATE_PATH = '/api-key/create'
const DELETE_PATH = '/api-key/delete'
const LIST_PATH = '/api-key/list'

/** The routes that answer one key: its stored scope is shown as a scope. */
const ONE_KEY_PATHS: ReadonlySet<string> = new Set(['/api-key/get', '/api-key/update'])

type HookCtx = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0]

const bodyOf = ({ body }: HookCtx): Readonly<Record<string, unknown>> =>
  typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}

const asRecord = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === 'object' && value !== null && !(value instanceof Response)
    ? (value as Record<string, unknown>)
    : undefined

/** A trace write failing never fails the request it rides on: it is logged, with its cause. */
const tracing = async (label: string, write: () => Promise<void>): Promise<void> => {
  try {
    await write()
  } catch (error) {
    logError(`[api-key-trace] ${label} failed; the request goes on`, error)
  }
}

/** Trace the expired keys before any key route, each of which may sweep them away. */
const traceBeforeKeyRoutes = (database: DatabaseService) => ({
  matcher: (ctx: { readonly path?: string }) => ctx.path?.startsWith(KEY_ROUTE_PREFIX) === true,
  handler: createAuthMiddleware(async () => {
    await tracing('expired keys', () => traceExpiredKeys(database))
  }),
})

/** Refuse a create whose `scope` the contract does not know, before any key exists. */
const refuseUnknownScope = {
  matcher: (ctx: { readonly path?: string }) => ctx.path === CREATE_PATH,
  handler: createAuthMiddleware(async (ctx) => {
    if (!decodeRequestedApiKeyScope(bodyOf(ctx)['scope']).ok) {
      throw new APIError('BAD_REQUEST', {
        message:
          "scope must be { access?: 'read' | 'full', surfaces?: ('api' | 'mcp')[] }, with at least one surface, each once",
        code: 'INVALID_API_KEY_SCOPE',
      })
    }
  }),
}

/** Trace the key a revocation names, as its caller's own, before the plugin deletes it. */
const traceRevocation = (database: DatabaseService) => ({
  matcher: (ctx: { readonly path?: string }) => ctx.path === DELETE_PATH,
  handler: createAuthMiddleware(async (ctx) => {
    const { keyId } = bodyOf(ctx)
    if (typeof keyId !== 'string' || keyId === '') return
    const ownerId = sessionUserId(await getSessionFromCtx(ctx, { disableRefresh: true }))
    if (ownerId === undefined) return
    await tracing('revocation', () => traceRevokedKey(database, { id: keyId, ownerId }))
  }),
})

/** The before hooks, in the order they run, after the plugin's own session hook. */
export const scopeAndTraceBeforeHooks = (database: DatabaseService | undefined) =>
  database === undefined
    ? [refuseUnknownScope]
    : [traceBeforeKeyRoutes(database), refuseUnknownScope, traceRevocation(database)]

/**
 * Once a key exists, store the scope it was asked for (the full scope when
 * none was) and show it in the answer. On a host pinned with
 * `SOVRIUM_DEV_CLOCK`, the key is dated on the development timeline too, in
 * its row and in the answer, as runs and conversations are: the plugin stamps
 * `new Date()` through the bare adapter, which no database hook sees.
 * `expiresAt` is left as the route computed it, from the real clock its
 * expiry is checked against.
 */
const storeScopeOnCreate = {
  matcher: (ctx: { readonly path?: string }) => ctx.path === CREATE_PATH,
  handler: createAuthMiddleware(async (ctx) => {
    const { returned } = ctx.context
    const created = asRecord(returned)
    if (!endpointSucceeded(returned) || created === undefined) return
    if (typeof created['id'] !== 'string') return
    const requested = decodeRequestedApiKeyScope(bodyOf(ctx)['scope'])
    if (!requested.ok) return
    const { createdAt } = devTimelineCreatedAt()
    const stamp = createdAt === undefined ? {} : { createdAt, updatedAt: createdAt }
    await ctx.context.adapter.update({
      model: 'apikey',
      where: [{ field: 'id', value: created['id'] }],
      update: { scope: encodeStoredApiKeyScope(requested.scope), ...stamp },
    })
    return ctx.json({ ...created, ...stamp, scope: requested.scope })
  }),
}

/** One key's answer, its stored scope shown as a scope. */
const showScopeOfOneKey = {
  matcher: (ctx: { readonly path?: string }) => ONE_KEY_PATHS.has(ctx.path ?? ''),
  handler: createAuthMiddleware(async (ctx) => {
    const { returned } = ctx.context
    const key = asRecord(returned)
    if (!endpointSucceeded(returned) || key === undefined) return
    return ctx.json({ ...key, scope: parseStoredApiKeyScope(key['scope']) })
  }),
}

const wantsRevoked = (ctx: HookCtx): boolean => {
  const query = ctx.query as { readonly includeRevoked?: unknown } | undefined
  return query?.includeRevoked === 'true' || query?.includeRevoked === true
}

/**
 * The key list: each key's scope shown as a scope, and, asked with
 * `includeRevoked=true`, the owner's dead keys' traces beside the keys.
 */
const showScopesAndTracesOnList = (database: DatabaseService | undefined) => ({
  matcher: (ctx: { readonly path?: string }) => ctx.path === LIST_PATH,
  handler: createAuthMiddleware(async (ctx) => {
    const { returned } = ctx.context
    const listed = asRecord(returned)
    if (!endpointSucceeded(returned) || listed === undefined) return
    const keys = Array.isArray(listed['apiKeys']) ? (listed['apiKeys'] as readonly unknown[]) : []
    const apiKeys = keys.map((key) => {
      const row = asRecord(key) ?? {}
      return { ...row, scope: parseStoredApiKeyScope(row['scope']) }
    })
    if (!wantsRevoked(ctx) || database === undefined) return ctx.json({ ...listed, apiKeys })
    const ownerId = sessionUserId(await getSessionFromCtx(ctx, { disableRefresh: true }))
    const revokedApiKeys = ownerId === undefined ? [] : await listTombstones(database, ownerId)
    return ctx.json({ ...listed, apiKeys, revokedApiKeys })
  }),
})

/** A revocation that did not go through keeps no trace of a key that still works. */
const reconcileRevocation = (database: DatabaseService) => ({
  matcher: (ctx: { readonly path?: string }) => ctx.path === DELETE_PATH,
  handler: createAuthMiddleware(async (ctx) => {
    const { keyId } = bodyOf(ctx)
    if (endpointSucceeded(ctx.context.returned) || typeof keyId !== 'string') return
    await tracing('revocation reconcile', () => untraceLiveKey(database, keyId))
  }),
})

/** The after hooks of the key routes. */
export const scopeAndTraceAfterHooks = (database: DatabaseService | undefined) => [
  storeScopeOnCreate,
  showScopeOfOneKey,
  showScopesAndTracesOnList(database),
  ...(database === undefined ? [] : [reconcileRevocation(database)]),
]
