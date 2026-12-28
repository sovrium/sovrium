/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operational writes under `/api/admin/*` that only the `admin-editor` tier
 * may make — ONE declarative list, read by both mirrors of
 * `admin-route-guards.ts`.
 *
 * Every console tier reads `/api/admin/*` (`requireAdminTier`). The writes below
 * change what the running app does — re-fire a run, pause an automation,
 * re-point a public redirect, store or drop an OAuth token, publish the design
 * system to a link holder, purge the image-transform cache, close or erase a
 * customer organisation — so the read-only `admin-viewer` tier, and the legacy
 * `operator` alias that resolves to it, are refused them with the same 404 a
 * stranger gets (S1: a read-only operator learns no more about a write route
 * than an anonymous caller does).
 *
 * It also holds, for an app serving several customer organisations, which
 * writes change the whole app and are therefore withheld from a key naming one
 * of them ({@link isWholeAppWrite}): all of them but the two that name a run or
 * records, whatever this list says.
 *
 * Adding an operational write route means adding ONE line here. What is
 * deliberately NOT listed:
 *
 *   - `POST /api/admin/buckets/:bucketName/files` — the console upload, kept
 *     open to the read-only tier by decision and documented as such;
 *   - `POST /api/admin/forms/:formName/submissions/_bulk` — a bulk READ by ids,
 *     which is why the list is method + path pairs and not "every non-GET";
 *   - the invitation resend / revoke — already admin-equivalent only, in their
 *     own handlers.
 *
 * The OAuth callback is a write on a GET: it persists the exchanged token.
 *
 * Hono's `.use(path, …)` ignores the method, and the reads on the same paths
 * (the links list, the shares list) must keep answering the viewer, so the
 * guard matches method AND path itself. `HEAD` is matched as `GET` because Hono
 * routes a `HEAD` request to the `GET` handler.
 */

import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import {
  adminNotFound,
  requireAdminEditor,
  type ContextWithSession,
} from '@/presentation/api/middleware/auth'
import { sharedChangeIsWithheld } from '@/presentation/api/middleware/caller-reach'
import type { AdminRoleResolvable } from '@/domain/models/app'
import type { Next } from 'hono'

type EditorOnlyWrite = readonly ['GET' | 'POST' | 'PATCH' | 'DELETE', string]

export const EDITOR_ONLY_WRITES: readonly EditorOnlyWrite[] = [
  ['POST', '/api/admin/automations/runs/:runId/retry'],
  ['POST', '/api/admin/automations/:name/pause'],
  ['POST', '/api/admin/automations/:name/resume'],
  ['POST', '/api/admin/links'],
  ['PATCH', '/api/admin/links/:slug'],
  ['DELETE', '/api/admin/links/:slug'],
  ['POST', '/api/admin/links/:slug/disable'],
  ['POST', '/api/admin/links/:slug/enable'],
  ['POST', '/api/admin/connections/:id/authorize'],
  ['POST', '/api/admin/connections/:id/disconnect'],
  ['GET', '/api/admin/connections/:name/callback'],
  ['POST', '/api/admin/design-system/shares'],
  ['DELETE', '/api/admin/design-system/shares/:id'],
  ['DELETE', '/api/admin/storage/transform-cache'],
  ['DELETE', '/api/admin/email/suppressions'],
  ['POST', '/api/admin/mcp/clients/:id/disconnect'],
  ['POST', '/api/admin/organizations/:id/close'],
  ['POST', '/api/admin/organizations/:id/erase'],
]

/** A route pattern as an anchored matcher: each `:param` is exactly one segment. */
const toMatcher = (pattern: string): RegExp =>
  new RegExp(`^${pattern.replace(/:[^/]+/g, '[^/]+')}$`)

type Route = readonly [method: string, pattern: string]

/** The method a request is routed by: Hono hands a `HEAD` to the `GET` handler. */
const routedMethodOf = (method: string): string =>
  method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase()

/** Whether a method and a path name one of `routes`. */
const namesOneOf = (routes: readonly Route[]) => {
  const matchers = routes.map(([method, pattern]) => [method, toMatcher(pattern)] as const)
  return (method: string, path: string): boolean =>
    matchers.some(([listed, matcher]) => listed === routedMethodOf(method) && matcher.test(path))
}

/** `true` when `method` + `path` name one of {@link EDITOR_ONLY_WRITES}. */
export const isEditorOnlyWrite = namesOneOf(EDITOR_ONLY_WRITES)

/**
 * The console requests other than a read by `GET` that name a run or records of
 * an organisation: each judges them itself, within the reach of its caller, so
 * a key naming one organisation has them answered for that one.
 */
export const NAMES_WHAT_ONE_ORGANIZATION_HOLDS: readonly Route[] = [
  ['POST', '/api/admin/automations/runs/:runId/retry'],
  ['POST', '/api/admin/forms/:formName/submissions/_bulk'],
]

const namesWhatOneOrganizationHolds = namesOneOf(NAMES_WHAT_ONE_ORGANIZATION_HOLDS)

/**
 * Whether a console request changes what serves the whole app: every one that is
 * not a read, but those of {@link NAMES_WHAT_ONE_ORGANIZATION_HOLDS}. A write
 * route added later is one until it is listed there.
 */
export const isWholeAppWrite = (method: string, path: string): boolean =>
  (!['GET', 'OPTIONS'].includes(routedMethodOf(method)) || isEditorOnlyWrite(method, path)) &&
  !namesWhatOneOrganizationHolds(method, path)

/**
 * Whether the request asks to change what serves the whole app with a key naming
 * one organisation. A person signed in, and a key naming none, are never refused
 * here: their role alone decides.
 */
const isWithheldWrite = async (c: ContextWithSession): Promise<boolean> =>
  isWholeAppWrite(c.req.method, c.req.path) && runDomainPromise(c, sharedChangeIsWithheld(c))

/**
 * The middleware both mirrors mount on `/api/admin/*`, after the tier guard: a
 * change to what serves the whole app is a missing route to a key naming one
 * organisation (`sharedChangeIsWithheld`), an editor-only write goes through
 * {@link requireAdminEditor}, and anything else passes untouched.
 */
export const requireAdminEditorOnWrites = (app?: AdminRoleResolvable | undefined) => {
  const editorGuard = requireAdminEditor(app)
  return async (c: ContextWithSession, next: Next) => {
    if (await isWithheldWrite(c)) return adminNotFound(c)
    return isEditorOnlyWrite(c.req.method, c.req.path) ? editorGuard(c, next) : next()
  }
}
