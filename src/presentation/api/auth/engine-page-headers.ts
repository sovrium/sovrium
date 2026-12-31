/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { ownLogoOf } from '@/presentation/render/page/engine-page-document-parts'
import type { App } from '@/domain/models/app'

/**
 * Never cached, never indexed, and its address named to nobody: the address of
 * a page the engine draws on its own holds what opens an account or lets a
 * program in. For its redirects too.
 */
export const KEPT_BY_NOBODY: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
}

/**
 * The headers of every answer of such a page. It loads the app's stylesheet
 * and fonts, and the app's logo when it draws one, from this site alone, runs
 * only the scripts under this nonce, and is shown inside no other page.
 * `forms` is where a form of it may be sent by the browser itself.
 */
export const enginePageHeaders = (
  nonce: string,
  app: App,
  forms: "'none'" | "'self'" = "'none'"
): Readonly<Record<string, string>> => ({
  ...KEPT_BY_NOBODY,
  'Content-Security-Policy': [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'self'",
    "font-src 'self'",
    ...(ownLogoOf(app) === undefined ? [] : ["img-src 'self'"]),
    "connect-src 'self'",
    `form-action ${forms}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; '),
})

/** An address of this site, or its root when the one given leads elsewhere. */
export const onThisSite = (address: string): string => toSafeRedirectPath(address) ?? '/'
