/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_DISPLAYED_APP_VERSION, formatAppIdentity } from './app-identity'

describe('formatAppIdentity', () => {
  test('names the app, its version and the engine version', () => {
    expect(formatAppIdentity({ name: 'acme-ops', version: '2.3.1', engineVersion: '0.28.0' })).toBe(
      'acme-ops v2.3.1 (Sovrium v0.28.0)'
    )
  })

  test('an app without a version shows the displayed default', () => {
    expect(formatAppIdentity({ name: 'crm', engineVersion: '0.28.0' })).toBe(
      `crm v${DEFAULT_DISPLAYED_APP_VERSION} (Sovrium v0.28.0)`
    )
  })
})
