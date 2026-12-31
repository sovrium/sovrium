/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_NOTIFY_DIGEST_CRON,
  parseSovriumAutomationAutopause,
  parseSovriumNotifyDigest,
  parseSovriumNotifyDigestCron,
  parseSovriumNotifyAutomations,
  parseSovriumNotifyTo,
} from './notifications'

describe('parseSovriumNotifyAutomations', () => {
  test('unset, empty and blank resolve to on', () => {
    expect(parseSovriumNotifyAutomations({})).toBe('on')
    expect(parseSovriumNotifyAutomations({ SOVRIUM_NOTIFY_AUTOMATIONS: '' })).toBe('on')
    expect(parseSovriumNotifyAutomations({ SOVRIUM_NOTIFY_AUTOMATIONS: '  ' })).toBe('on')
  })

  test('on and off are read as themselves', () => {
    expect(parseSovriumNotifyAutomations({ SOVRIUM_NOTIFY_AUTOMATIONS: 'on' })).toBe('on')
    expect(parseSovriumNotifyAutomations({ SOVRIUM_NOTIFY_AUTOMATIONS: 'off' })).toBe('off')
  })

  test('a value an operator might mean as off throws, naming the variable', () => {
    expect(() => parseSovriumNotifyAutomations({ SOVRIUM_NOTIFY_AUTOMATIONS: 'false' })).toThrow(
      /SOVRIUM_NOTIFY_AUTOMATIONS/
    )
  })
})

describe('parseSovriumNotifyTo', () => {
  test('unset and empty resolve to no addresses', () => {
    expect(parseSovriumNotifyTo({})).toEqual([])
    expect(parseSovriumNotifyTo({ SOVRIUM_NOTIFY_TO: '' })).toEqual([])
  })

  test('splits on commas, trims, and skips empty entries', () => {
    expect(
      parseSovriumNotifyTo({ SOVRIUM_NOTIFY_TO: ' ops@example.com, ,oncall@example.com ,' })
    ).toEqual(['ops@example.com', 'oncall@example.com'])
  })

  test('an entry that is not an email throws, naming the variable and the entry', () => {
    expect(() =>
      parseSovriumNotifyTo({ SOVRIUM_NOTIFY_TO: 'ops@example.com, not-an-address' })
    ).toThrow(/SOVRIUM_NOTIFY_TO.*not-an-address/)
  })
})

describe('parseSovriumAutomationAutopause', () => {
  test('unset, empty and blank mean automatic pausing is off', () => {
    expect(parseSovriumAutomationAutopause({})).toBeUndefined()
    expect(parseSovriumAutomationAutopause({ SOVRIUM_AUTOMATION_AUTOPAUSE: '' })).toBeUndefined()
    expect(parseSovriumAutomationAutopause({ SOVRIUM_AUTOMATION_AUTOPAUSE: '  ' })).toBeUndefined()
  })

  test('a positive whole number is the threshold', () => {
    expect(parseSovriumAutomationAutopause({ SOVRIUM_AUTOMATION_AUTOPAUSE: '3' })).toBe(3)
    expect(parseSovriumAutomationAutopause({ SOVRIUM_AUTOMATION_AUTOPAUSE: ' 10 ' })).toBe(10)
  })

  test('zero, negatives, decimals and words refuse, naming the variable and value', () => {
    for (const value of ['0', '-1', '2.5', 'three', 'on']) {
      expect(() =>
        parseSovriumAutomationAutopause({ SOVRIUM_AUTOMATION_AUTOPAUSE: value })
      ).toThrow(
        `SOVRIUM_AUTOMATION_AUTOPAUSE must be a positive whole number of consecutive failures, or unset; "${value}" is not one.`
      )
    }
  })
})

describe('parseSovriumNotifyDigest', () => {
  test('unset, empty and blank resolve to weekly', () => {
    expect(parseSovriumNotifyDigest({})).toBe('weekly')
    expect(parseSovriumNotifyDigest({ SOVRIUM_NOTIFY_DIGEST: '' })).toBe('weekly')
    expect(parseSovriumNotifyDigest({ SOVRIUM_NOTIFY_DIGEST: '  ' })).toBe('weekly')
  })

  test('weekly and off are read as themselves', () => {
    expect(parseSovriumNotifyDigest({ SOVRIUM_NOTIFY_DIGEST: 'weekly' })).toBe('weekly')
    expect(parseSovriumNotifyDigest({ SOVRIUM_NOTIFY_DIGEST: 'off' })).toBe('off')
  })

  test('any other value throws, naming the variable', () => {
    for (const value of ['on', 'daily', 'false']) {
      expect(() => parseSovriumNotifyDigest({ SOVRIUM_NOTIFY_DIGEST: value })).toThrow(
        /SOVRIUM_NOTIFY_DIGEST/
      )
    }
  })
})

describe('parseSovriumNotifyDigestCron', () => {
  test('unset, empty and blank resolve to Mondays at 08:00', () => {
    expect(parseSovriumNotifyDigestCron({})).toBe(DEFAULT_NOTIFY_DIGEST_CRON)
    expect(parseSovriumNotifyDigestCron({ SOVRIUM_NOTIFY_DIGEST_CRON: ' ' })).toBe('0 8 * * 1')
  })

  test('a valid five-field expression is kept, its spacing normalised', () => {
    expect(parseSovriumNotifyDigestCron({ SOVRIUM_NOTIFY_DIGEST_CRON: '30  7 * * 5' })).toBe(
      '30 7 * * 5'
    )
  })

  test('an invalid or six-field expression refuses, naming the variable and value', () => {
    for (const value of ['every monday', '61 8 * * 1', '0 0 8 * * 1', '0 8 * *']) {
      expect(() => parseSovriumNotifyDigestCron({ SOVRIUM_NOTIFY_DIGEST_CRON: value })).toThrow(
        `SOVRIUM_NOTIFY_DIGEST_CRON must be a five-field cron expression such as "0 8 * * 1"; "${value}" is not one.`
      )
    }
  })
})
