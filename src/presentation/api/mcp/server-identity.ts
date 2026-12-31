/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { isOwnOrigin } from '@/domain/kernel/url/own-origin'
import { appIconsOf, declaresFavicon } from '@/domain/models/app/install/install-service'
import { normalizeFavicons } from '@/domain/models/app/pages/meta/favicon-transformer'
import { declaredBaseUrl } from '@/domain/models/process-env/server'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'

/** One icon a client may show beside the server's name (the MCP `Icon`). */
export interface McpServerIcon {
  readonly src: string
  readonly mimeType?: string
  readonly sizes: string[]
}

/**
 * The server's MCP identity (the MCP `Implementation`), stamped in every
 * `server/discover` answer and given to an older client's `initialize`.
 */
export interface McpServerIdentity {
  readonly name: string
  readonly version: string
  readonly title: string
  readonly description?: string
  readonly websiteUrl?: string
  readonly icons?: McpServerIcon[]
}

/** The origin `BASE_URL` declares, when it is an `http(s)` address with no credentials. */
const publicOriginOf = (env: ProcessEnvShape): string | undefined => {
  const parsed = URL.parse(declaredBaseUrl(env) ?? '')
  if (parsed === null || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    return undefined
  }
  return parsed.username === '' && parsed.password === '' ? parsed.origin : undefined
}

/**
 * The home page's 192, 512 and SVG favicons as absolute addresses on the
 * app's own `https` origin; none for an app that declares no favicon (the
 * engine's default one is not the app's), an origin that is not `https`, or
 * an entry that resolves to another origin.
 */
const iconsOf = (app: App, origin: string | undefined): McpServerIcon[] => {
  if (origin === undefined || !origin.startsWith('https:') || !declaresFavicon(app)) return []
  const home = (app.pages ?? []).find((page) => page.path === '/')
  return appIconsOf(normalizeFavicons(home?.meta?.favicons) ?? []).flatMap((icon) => {
    const src = toSafeAssetUrl(URL.parse(icon.href, `${origin}/`)?.href)
    if (src === undefined || !isOwnOrigin(src, origin)) return []
    return [
      {
        src,
        ...(icon.type === undefined ? {} : { mimeType: icon.type }),
        sizes: [icon.sizes ?? 'any'],
      },
    ]
  })
}

/**
 * The identity a client shows for this server: its `name` stays
 * `sovrium-{app}` (clients key tools by it); `title` is the display name, else
 * the name; then the app's description, its public address and its icons.
 * Built once per mount from what the app declares and `BASE_URL`, never from a
 * request.
 */
export const mcpServerIdentityOf = (app: App, env: ProcessEnvShape): McpServerIdentity => {
  const origin = publicOriginOf(env)
  const icons = iconsOf(app, origin)
  return {
    name: `sovrium-${app.name}`,
    version: app.version ?? '0.0.0',
    title: app.displayName ?? app.name,
    ...(app.description === undefined ? {} : { description: app.description }),
    ...(origin === undefined ? {} : { websiteUrl: origin }),
    ...(icons.length === 0 ? {} : { icons }),
  }
}
