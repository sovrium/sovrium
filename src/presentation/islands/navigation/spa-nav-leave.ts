/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The full navigation a swap declined, shared by the console's navigation
 * island and the app's navigation engine.
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'

/** A URL's path, query and fragment when it is on this document's origin. */
const sameOriginPath = (url: string): string | undefined => {
  try {
    const parsed = new URL(url, window.location.href)
    return parsed.origin === window.location.origin
      ? parsed.href.slice(parsed.origin.length)
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Run the full navigation a swap declined: to the URL the server redirected
 * to when it said so, else to the URL that was asked for.
 *
 * Both are same-origin in practice — the click resolver refuses any other
 * origin and a redirect that left it fails the fetch — and the canonical check
 * makes that a guarantee rather than an observation.
 */
export const runFullNavigation = (fallbackUrl: string, requestedUrl: string): void => {
  const target = toSafeRedirectPath(sameOriginPath(fallbackUrl) ?? sameOriginPath(requestedUrl))
  if (target !== undefined) window.location.assign(target)
}
