/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Probe rows for removals on a page's `meta` (resource hints, analytics providers). */

import { type Json, topLevelKey, type ProbeEntry } from './shapes'

/** The meta every probe page carries, nothing about hints. */
const META = { lang: 'en-US', title: 'Home' } as const

/** An app whose one page carries `meta`, for both sides of a probe. */
const pageWithMeta = (meta: Json): Json => ({
  pages: [{ name: 'home', path: '/', meta: { ...META, ...meta }, components: [] }],
})

/** A Plausible provider loading its tag from its own origin. */
const PLAUSIBLE = {
  name: 'plausible',
  scripts: [{ src: 'https://plausible.io/js/script.js', defer: true }],
} as const

export const META_PROBES: readonly ProbeEntry[] = [
  [
    '`pages[].meta.preload`',
    [
      topLevelKey(
        pageWithMeta({}),
        pageWithMeta({
          preload: [
            { href: '/fonts/inter.woff2', as: 'font', type: 'font/woff2', crossorigin: true },
          ],
        })
      ),
    ],
  ],
  [
    '`pages[].meta.dnsPrefetch`',
    [
      topLevelKey(
        pageWithMeta({}),
        pageWithMeta({ dnsPrefetch: ['https://fonts.googleapis.com'] })
      ),
    ],
  ],
  [
    '`pages[].meta.analytics.providers[].dnsPrefetch`',
    [
      topLevelKey(
        pageWithMeta({ analytics: { providers: [PLAUSIBLE] } }),
        pageWithMeta({
          analytics: { providers: [{ ...PLAUSIBLE, dnsPrefetch: 'https://plausible.io' }] },
        })
      ),
    ],
  ],
]
