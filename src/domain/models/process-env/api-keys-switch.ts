/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readOnOffSwitch, type OnOffReading } from './on-off-switch'

/**
 * `SOVRIUM_API_KEYS`: the operator's switch for the API-key credential.
 *
 * `off` turns API keys off for the instance whatever `auth.apiKeys` says: a
 * key sent in `x-api-key` is ignored and the request answered as the same
 * request without it, the key endpoints answer 404, and the keys already made
 * are kept, so `on` (or unsetting it) brings them back. Unset is `on`.
 */

/** The variable that turns API keys off. */
export const API_KEYS_SWITCH_VAR = 'SOVRIUM_API_KEYS'

/** Read `SOVRIUM_API_KEYS`. */
export const parseApiKeysSwitch = (raw: string | undefined): OnOffReading =>
  readOnOffSwitch(API_KEYS_SWITCH_VAR, raw)
