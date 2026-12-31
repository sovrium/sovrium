/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Probe rows for removals under `languages`. */

import { nestedKey, type Json, type ProbeEntry } from './shapes'

/** An English and French app, as a 0.47 config declared it. */
const BILINGUAL: Json = {
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
}

export const LANGUAGES_PROBES: readonly ProbeEntry[] = [
  [
    '`languages.persistSelection`',
    [
      nestedKey('app', BILINGUAL, ['languages', 'persistSelection'], false),
      nestedKey('app', BILINGUAL, ['languages', 'persistSelection'], true),
    ],
  ],
]
