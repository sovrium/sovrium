/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { API_KEYS_SWITCH_VAR, parseApiKeysSwitch } from './api-keys-switch'

describe('SOVRIUM_API_KEYS', () => {
  test('is on when unset, off with off', () => {
    expect(parseApiKeysSwitch(undefined)).toEqual({ ok: true, on: true })
    expect(parseApiKeysSwitch('off')).toEqual({ ok: true, on: false })
  })

  test('refuses another value, naming the variable', () => {
    const reading = parseApiKeysSwitch('disabled')
    expect(!reading.ok && reading.refusal).toContain(`${API_KEYS_SWITCH_VAR}: "disabled"`)
  })
})
