/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  allowancePeriodOf,
  allowanceWindowAt,
  estimatedTurnTokens,
  heldRolesOf,
  memberAllowanceOf,
  memberAllowanceRefusal,
} from './member-allowance-service'

describe('memberAllowanceOf', () => {
  const perMember = { tokens: 1000, roles: { admin: 3000, viewer: 200 } }

  test('a member holding no listed role gets the default', () => {
    expect(memberAllowanceOf(perMember, ['member'])).toBe(1000)
  })

  test('a listed role replaces the default, even when smaller', () => {
    expect(memberAllowanceOf(perMember, ['viewer'])).toBe(200)
  })

  test('a member holding several listed roles gets the largest', () => {
    expect(memberAllowanceOf(perMember, ['viewer', 'admin'])).toBe(3000)
  })

  test('no roles listed at all means the default for everyone', () => {
    expect(memberAllowanceOf({ tokens: 50 }, ['admin'])).toBe(50)
  })
})

describe('heldRolesOf', () => {
  test('reads one role, several, and none', () => {
    expect(heldRolesOf('admin')).toEqual(['admin'])
    expect(heldRolesOf('admin, member')).toEqual(['admin', 'member'])
    expect(heldRolesOf('')).toEqual([])
  })
})

describe('allowanceWindowAt', () => {
  const now = new Date('2026-11-12T23:30:00.000Z')

  test('a month runs from its first day to the next, UTC', () => {
    const window = allowanceWindowAt('month', now)
    expect(window.start.toISOString()).toBe('2026-11-01T00:00:00.000Z')
    expect(window.resetsAt.toISOString()).toBe('2026-12-01T00:00:00.000Z')
  })

  test('December rolls over into the next year', () => {
    const window = allowanceWindowAt('month', new Date('2026-12-31T23:59:59.000Z'))
    expect(window.resetsAt.toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })

  test('a day runs from midnight to midnight, UTC', () => {
    const window = allowanceWindowAt('day', now)
    expect(window.start.toISOString()).toBe('2026-11-12T00:00:00.000Z')
    expect(window.resetsAt.toISOString()).toBe('2026-11-13T00:00:00.000Z')
  })
})

describe('allowancePeriodOf', () => {
  test('defaults to month', () => {
    expect(allowancePeriodOf({ tokens: 1 })).toBe('month')
    expect(allowancePeriodOf({ tokens: 1, period: 'day' })).toBe('day')
  })
})

describe('estimatedTurnTokens', () => {
  test('counts one token per four characters, rounded up', () => {
    expect(estimatedTurnTokens(10, 3)).toBe(4)
    expect(estimatedTurnTokens(0, 0)).toBe(0)
    expect(estimatedTurnTokens(4000, 400)).toBe(1100)
  })
})

describe('memberAllowanceRefusal', () => {
  test('names the period and the agent', () => {
    expect(memberAllowanceRefusal('month', 'kit')).toBe(
      "Monthly AI allowance reached for agent 'kit'"
    )
    expect(memberAllowanceRefusal('day', 'kit')).toBe("Daily AI allowance reached for agent 'kit'")
  })
})
