/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readOnOffSwitch } from './on-off-switch'

describe('readOnOffSwitch', () => {
  test('is on when unset or empty', () => {
    expect(readOnOffSwitch('X', undefined)).toEqual({ ok: true, on: true })
    expect(readOnOffSwitch('X', ' ')).toEqual({ ok: true, on: true })
  })

  test('reads on and off in any letter case', () => {
    expect(readOnOffSwitch('X', 'ON')).toEqual({ ok: true, on: true })
    expect(readOnOffSwitch('X', ' Off ')).toEqual({ ok: true, on: false })
  })

  test('refuses any other value, naming the variable and the value', () => {
    for (const value of ['false', '0', 'disabled']) {
      const reading = readOnOffSwitch('SOVRIUM_X', value)
      expect(reading.ok).toBe(false)
      expect(!reading.ok && reading.refusal).toContain(`SOVRIUM_X: "${value}"`)
    }
  })
})
