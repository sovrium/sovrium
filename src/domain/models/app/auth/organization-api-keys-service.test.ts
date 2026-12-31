/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { daysBetween, holderOf, isKeyOf } from './organization-api-keys-service'

describe('isKeyOf', () => {
  test('is the key held at her address, and never one held at none', () => {
    expect(isKeyOf({ holder: 'theo@larkfield.example' }, 'theo@larkfield.example')).toBe(true)
    expect(isKeyOf({ holder: 'priya@larkfield.example' }, 'theo@larkfield.example')).toBe(false)
    expect(isKeyOf({ holder: '' }, '')).toBe(false)
  })
})

describe('holderOf', () => {
  test('is her name, or her address when her account has none', () => {
    const holder = 'theo@larkfield.example'
    expect(holderOf({ holder, holderName: 'Theo Marsh' })).toBe('Theo Marsh')
    expect(holderOf({ holder, holderName: ' ' })).toBe(holder)
    expect(holderOf({ holder, holderName: null })).toBe(holder)
  })
})

describe('daysBetween', () => {
  test('counts the days of the calendar, not the hours', () => {
    expect(daysBetween('2026-12-23T23:59:00.000Z', '2026-12-24T00:01:00.000Z')).toBe(1)
    expect(daysBetween('2026-12-24T00:01:00.000Z', '2026-12-24T23:59:00.000Z')).toBe(0)
    expect(daysBetween('2026-11-24T12:00:00.000Z', '2026-12-24T12:00:00.000Z')).toBe(30)
  })

  test('is none for an instant still to come', () => {
    expect(daysBetween('2026-12-25T00:01:00.000Z', '2026-12-24T23:59:00.000Z')).toBe(0)
  })
})
