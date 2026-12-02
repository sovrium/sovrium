/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a page request is from: the session the config's reader resolves, and
 * whether that caller asked for (and may see) the preview of a draft. Read by
 * the page routes before they render through `page-render-pipeline.ts`.
 */

import type { HonoAppConfig } from '../../../application/ports/contracts/hono-app-config'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * Extracts session info from request headers using the config's getSession callback
 */
export async function extractSession(
  config: HonoAppConfig,
  headers: Headers
): Promise<SessionInfo | undefined> {
  return config.getSession ? config.getSession(headers) : undefined
}

const EDITORIAL_ROLES: ReadonlySet<string> = new Set(['admin', 'editor'])

/**
 * Resolve the `previewMode` flag.
 *
 * Returns `true` only when:
 *  1. The request URL carries `?preview=true`, AND
 *  2. The active session belongs to a built-in editorial role (`admin` or
 *     `editor`).
 *
 * Anonymous visitors and members/viewers see the same 404 they would
 * otherwise see on a draft slug — the preview path is privileged opt-in,
 * not a security boundary. Reading the query string explicitly (rather
 * than passing the whole URL through) keeps the page renderer pure and
 * Hono-agnostic.
 */
export function resolvePreviewMode(
  c: { readonly req: { readonly query: (key: string) => string | undefined } },
  session: SessionInfo | undefined
): boolean {
  if (session === undefined) return false
  if (!EDITORIAL_ROLES.has(session.role)) return false
  return c.req.query('preview') === 'true'
}
