/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which surface a request path belongs to, as the account gate and the
 * console's network gate read it: the HTTP API (`/api/*` and the MCP
 * endpoint), the operator console (its mount, plus the two API families that
 * serve it, which belong to both), or the app's pages. Static assets read no
 * session and are told apart so the gates can skip them.
 */

import type { NetworkSurface } from '@/domain/models/app/auth/network-access-service'

/** File extensions served as static assets, which read no session. */
const STATIC_EXTENSIONS: ReadonlySet<string> = new Set([
  'avif',
  'css',
  'gif',
  'ico',
  'jpeg',
  'jpg',
  'js',
  'map',
  'mjs',
  'otf',
  'png',
  'svg',
  'ttf',
  'webmanifest',
  'webp',
  'woff',
  'woff2',
])

/** Whether a path is a static asset: the engine's `/assets/*`, or a public file of a static type. */
export const isStaticAssetPath = (path: string): boolean => {
  if (path.startsWith('/assets/')) return true
  const lastSegment = path.slice(path.lastIndexOf('/') + 1)
  const dot = lastSegment.lastIndexOf('.')
  return dot > 0 && STATIC_EXTENSIONS.has(lastSegment.slice(dot + 1).toLowerCase())
}

/** Whether `path` is `prefix` itself or a path under it. */
const isUnder = (path: string, prefix: string): boolean =>
  path === prefix || path.startsWith(`${prefix}/`)

/** Whether a path is the HTTP API: `/api/*` or the MCP endpoint. */
export const isApiSurfacePath = (path: string): boolean =>
  isUnder(path, '/api') || isUnder(path, '/mcp')

/**
 * The API families the operator console is served by: its reads, and account
 * administration. A request there is a console request as much as an API one.
 */
const CONSOLE_API_PREFIXES: readonly string[] = ['/api/admin', '/api/auth/admin']

/**
 * Whether a path belongs to the operator console: under one of the paths it
 * is mounted at, or one of the API families that serve it.
 */
export const isConsolePath = (path: string, consoleBasePaths: readonly string[]): boolean =>
  [...consoleBasePaths, ...CONSOLE_API_PREFIXES].some((prefix) => isUnder(path, prefix))

/**
 * The surfaces a request path is judged on: one, or both `api` and `console`
 * for the console's own API, whose request must be allowed on each.
 */
export const surfacesOf = (
  path: string,
  consoleBasePaths: readonly string[]
): readonly NetworkSurface[] => {
  const console = isConsolePath(path, consoleBasePaths)
  if (isApiSurfacePath(path)) return console ? ['api', 'console'] : ['api']
  return console ? ['console'] : ['app']
}
