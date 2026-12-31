/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  credentialRequestLifetimeMs,
  DEFAULT_CREDENTIAL_REQUEST_LIFETIME_MS,
} from './credential-request-lifetime-service'

const HOUR = 3_600_000

describe('credentialRequestLifetimeMs', () => {
  test('reads hours and days, 72 hours by default', () => {
    expect(credentialRequestLifetimeMs(undefined)).toBe(DEFAULT_CREDENTIAL_REQUEST_LIFETIME_MS)
    expect(credentialRequestLifetimeMs('1h')).toBe(HOUR)
    expect(credentialRequestLifetimeMs('48h')).toBe(48 * HOUR)
    expect(credentialRequestLifetimeMs('168h')).toBe(168 * HOUR)
    expect(credentialRequestLifetimeMs('7d')).toBe(168 * HOUR)
  })

  test('refuses anything under an hour, over seven days, or not hours or days', () => {
    for (const refused of ['0h', '169h', '8d', '999h', '1m', '', 'h', '01h', '2w', '1.5h']) {
      expect(credentialRequestLifetimeMs(refused)).toBeUndefined()
    }
  })
})
