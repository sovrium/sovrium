/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isRelayedTriggerType,
  OUTSIDE_RELAY,
  parseRelay,
  relayFrom,
  relayNamesRun,
} from './run-relay-service'

describe('parseRelay', () => {
  test('reads the run that fed this one and how far it had got', () => {
    expect(parseRelay({ run: 'r-1', through: 2 })).toEqual({ run: 'r-1', through: 2 })
  })

  test('reads a relay from outside the app', () => {
    expect(parseRelay({ outside: true })).toEqual(OUTSIDE_RELAY)
  })

  test('reads no relay from nothing, or from a shape it does not know', () => {
    expect(parseRelay(null)).toBeUndefined()
    expect(parseRelay(undefined)).toBeUndefined()
    expect(parseRelay({ run: '' })).toBeUndefined()
    expect(parseRelay('r-1')).toBeUndefined()
  })

  test('a missing step count reads as none of its steps', () => {
    expect(parseRelay({ run: 'r-1' })).toEqual({ run: 'r-1', through: 0 })
  })
})

describe('relayFrom', () => {
  test('never counts a negative or fractional step', () => {
    expect(relayFrom('r', -3)).toEqual({ run: 'r', through: 0 })
    expect(relayFrom('r', 2.7)).toEqual({ run: 'r', through: 2 })
  })
})

describe('relayNamesRun', () => {
  test('a relay naming the run that fed this one names a run', () => {
    expect(relayNamesRun({ run: 'r-1', through: 1 })).toBe(true)
  })

  test('a relay from outside, or none at all, names no run', () => {
    expect(relayNamesRun({ outside: true })).toBe(false)
    expect(relayNamesRun(null)).toBe(false)
    expect(relayNamesRun({ run: '' })).toBe(false)
  })
})

describe('isRelayedTriggerType', () => {
  test('a call and a failure handler are fed by another run', () => {
    expect(isRelayedTriggerType('automation-call')).toBe(true)
    expect(isRelayedTriggerType('automation-failure')).toBe(true)
  })

  test('no other trigger is', () => {
    for (const type of ['record', 'webhook', 'cron', 'manual', undefined]) {
      expect(isRelayedTriggerType(type)).toBe(false)
    }
  })
})
