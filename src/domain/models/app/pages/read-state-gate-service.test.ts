/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { combineReadStates, readGateHolds, settledReadState } from './read-state-gate-service'

describe('combineReadStates', () => {
  test('a failure wins over every other state', () => {
    expect(combineReadStates(['nonEmpty', 'loading', 'failed'])).toBe('failed')
  })

  test('an unsettled subscriber, or none at all, reads loading', () => {
    expect(combineReadStates(['nonEmpty', 'loading'])).toBe('loading')
    expect(combineReadStates([])).toBe('loading')
  })

  test('one row anywhere reads nonEmpty, else empty', () => {
    expect(combineReadStates(['empty', 'nonEmpty'])).toBe('nonEmpty')
    expect(combineReadStates(['empty', 'empty'])).toBe('empty')
  })
})

describe('readGateHolds', () => {
  test('one state, or any of a list', () => {
    expect(readGateHolds({ channel: 'quotes', state: 'failed' }, 'failed')).toBe(true)
    expect(readGateHolds({ channel: 'quotes', state: 'failed' }, 'empty')).toBe(false)
    const gate = { component: 'grid', state: ['loading', 'nonEmpty'] } as const
    expect(readGateHolds(gate, 'loading')).toBe(true)
    expect(readGateHolds(gate, 'empty')).toBe(false)
  })
})

describe('settledReadState', () => {
  test('a failed read is failed whatever rows it kept', () => {
    expect(settledReadState(true, 3)).toBe('failed')
  })

  test('a read with no answer yet keeps the previous state', () => {
    expect(settledReadState(false, undefined)).toBeUndefined()
  })

  test('rows decide between empty and nonEmpty', () => {
    expect(settledReadState(false, 0)).toBe('empty')
    expect(settledReadState(false, 2)).toBe('nonEmpty')
  })
})
