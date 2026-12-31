/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Probe rows for removals under the top-level `analytics` block. */

import { topLevelKey, type ProbeEntry } from './shapes'

/** The analytics block both sides of every probe share. */
const BASE = { retentionDays: 90 } as const

export const ANALYTICS_PROBES: readonly ProbeEntry[] = [
  [
    '`analytics.respectDoNotTrack`',
    [
      topLevelKey({ analytics: BASE }, { analytics: { ...BASE, respectDoNotTrack: true } }),
      topLevelKey({ analytics: BASE }, { analytics: { ...BASE, respectDoNotTrack: false } }),
    ],
  ],
  [
    '`analytics.respectGlobalPrivacyControl`',
    [
      topLevelKey(
        { analytics: BASE },
        { analytics: { ...BASE, respectGlobalPrivacyControl: false } }
      ),
    ],
  ],
  [
    '`analytics.sessionTimeout`',
    [topLevelKey({ analytics: BASE }, { analytics: { ...BASE, sessionTimeout: 15 } })],
  ],
]
