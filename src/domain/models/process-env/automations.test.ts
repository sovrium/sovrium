/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  parseSovriumAutomationHeldRunDays,
  resolveAutomationHeldRunDays,
  DEFAULT_AUTOMATION_RUN_TIMEOUT_MS,
  parseSovriumAutomationDefaultTimeoutMs,
  parseSovriumAutomationRunRetentionDays,
  resolveAutomationDefaultTimeoutMs,
} from './automations'

const read = (value: string | undefined) =>
  parseSovriumAutomationDefaultTimeoutMs({ SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS: value })

describe('parseSovriumAutomationDefaultTimeoutMs', () => {
  test('unset, empty or blank is fifteen minutes', () => {
    expect(DEFAULT_AUTOMATION_RUN_TIMEOUT_MS).toBe(900_000)
    expect(parseSovriumAutomationDefaultTimeoutMs({})).toBe(900_000)
    expect(read('')).toBe(900_000)
    expect(read('   ')).toBe(900_000)
  })

  test('accepts a whole number of milliseconds inside the range, bounds included', () => {
    expect(read('1000')).toBe(1000)
    expect(read(' 120000 ')).toBe(120_000)
    expect(read('3600000')).toBe(3_600_000)
  })

  test.each(['999', '3600001', '0', '-5000', '1.5', '15m', '1e6', 'Infinity'])(
    'refuses %p, naming the variable and the value',
    (value) => {
      expect(() => read(value)).toThrow(
        `SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS must be a whole number of milliseconds between 1000 and 3600000; "${value}" is not one.`
      )
    }
  )
})

describe('resolveAutomationDefaultTimeoutMs', () => {
  test('answers the value when valid, and the default when unset or invalid, never throwing', () => {
    expect(
      resolveAutomationDefaultTimeoutMs({ SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS: '5000' })
    ).toBe(5000)
    expect(resolveAutomationDefaultTimeoutMs({})).toBe(900_000)
    expect(
      resolveAutomationDefaultTimeoutMs({ SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS: '15m' })
    ).toBe(900_000)
  })
})

const days = (value: string | undefined) =>
  parseSovriumAutomationRunRetentionDays({ SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS: value })

describe('parseSovriumAutomationRunRetentionDays', () => {
  test('unset, empty or blank keeps ninety days of runs', () => {
    expect(parseSovriumAutomationRunRetentionDays({})).toBe(90)
    expect(days('')).toBe(90)
    expect(days('  ')).toBe(90)
  })

  test('accepts a whole number of days inside the range, bounds included', () => {
    expect(days('1')).toBe(1)
    expect(days(' 7 ')).toBe(7)
    expect(days('36500')).toBe(36_500)
  })

  test('refuses anything else, naming the variable and the value', () => {
    for (const bad of ['0', '-1', '7d', '1.5', '36501', 'forever']) {
      expect(() => days(bad)).toThrow(
        `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS must be a whole number of days between 1 and 36500; "${bad}" is not one.`
      )
    }
  })
})

describe('parseSovriumAutomationHeldRunDays', () => {
  test('unset is seven days; a whole number from 1 to 90 is read', () => {
    expect(parseSovriumAutomationHeldRunDays({})).toBe(7)
    expect(parseSovriumAutomationHeldRunDays({ SOVRIUM_AUTOMATION_HELD_RUN_DAYS: '30' })).toBe(30)
  })

  test('anything else refuses naming the variable', () => {
    for (const value of ['0', '91', '1.5', 'week']) {
      expect(() =>
        parseSovriumAutomationHeldRunDays({ SOVRIUM_AUTOMATION_HELD_RUN_DAYS: value })
      ).toThrow(/SOVRIUM_AUTOMATION_HELD_RUN_DAYS/)
    }
    expect(resolveAutomationHeldRunDays({ SOVRIUM_AUTOMATION_HELD_RUN_DAYS: 'week' })).toBe(7)
  })
})
