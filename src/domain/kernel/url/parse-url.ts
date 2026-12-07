/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reading a URL, or one of its path segments, from text the caller does not
 * trust.
 *
 * `new URL` throws on text that is not a URL, so every reader wrapped it in
 * its own `try`. This is that `try`, once: it never throws. A default is
 * `parseUrl(text) ?? fallback`, since a URL is never `undefined`.
 *
 * `URL.parse` does the same, but only in browsers from 2024 on; this works in
 * every browser an island supports.
 *
 * Whether the URL is SAFE to follow is another question, with its own helpers
 * in this topic: `toSafeRedirectPath` (`redirect-safety.ts`), `toSafeAssetUrl`
 * (`asset-url-safety.ts`), `toSafeContactAddress` (`contact-address-safety.ts`).
 *
 * Pure: no clock, no randomness, no I/O. Browser-safe.
 */

/**
 * The URL `text` spells, resolved against `base` when one is given, or
 * `undefined` when it is not a URL (or `base` is not one).
 *
 * ```ts
 * parseUrl('https://a.example/x')?.host  // 'a.example'
 * parseUrl('/x', 'https://a.example')?.href // 'https://a.example/x'
 * parseUrl('not a url')                  // undefined
 * ```
 */
export const parseUrl = (
  text: string,
  base?: string | Readonly<URL>
): Readonly<URL> | undefined => {
  try {
    return base === undefined ? new URL(text) : new URL(text, base)
  } catch {
    return undefined
  }
}

/**
 * A path segment as the person wrote it: `enduser%40example.com` is the
 * address `enduser@example.com`. `decodeURIComponent` THROWS on a malformed
 * escape (`%E0%A4%A`, a bare `%`), and a path is data someone else shaped, so
 * a segment that does not decode is kept as it arrived rather than refused.
 */
export const decodeSegment = (segment: string): string => {
  if (!segment.includes('%')) return segment
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}
