/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseSovriumAdmin, SOVRIUM_ADMIN_VAR } from './admin'

describe('parseSovriumAdmin', () => {
  test('defaults to on when unset, empty or whitespace', () => {
    // The console is a default capability: an operator who has never heard of
    // this variable must still get one.
    expect(parseSovriumAdmin({})).toBe('on')
    expect(parseSovriumAdmin({ [SOVRIUM_ADMIN_VAR]: '' })).toBe('on')
    expect(parseSovriumAdmin({ [SOVRIUM_ADMIN_VAR]: '   ' })).toBe('on')
  })

  test('accepts both postures, case- and whitespace-insensitively', () => {
    expect(parseSovriumAdmin({ [SOVRIUM_ADMIN_VAR]: 'off' })).toBe('off')
    expect(parseSovriumAdmin({ [SOVRIUM_ADMIN_VAR]: 'OFF' })).toBe('off')
    expect(parseSovriumAdmin({ [SOVRIUM_ADMIN_VAR]: ' off ' })).toBe('off')
    expect(parseSovriumAdmin({ [SOVRIUM_ADMIN_VAR]: 'on' })).toBe('on')
  })

  test.each(['false', '0', 'disabled', 'no', 'true'])(
    'refuses %p rather than reading it as "not off, so on"',
    (value) => {
      // The whole point of the throw. Every one of these is something an
      // operator would reasonably expect to switch the console OFF; a lenient
      // parser would leave the console live on all of them, and be believed.
      expect(() => parseSovriumAdmin({ [SOVRIUM_ADMIN_VAR]: value })).toThrow(/SOVRIUM_ADMIN/)
    }
  )

  test('names the accepted vocabulary in the refusal', () => {
    expect(() => parseSovriumAdmin({ [SOVRIUM_ADMIN_VAR]: 'false' })).toThrow(/"on" or "off"/)
  })
})
