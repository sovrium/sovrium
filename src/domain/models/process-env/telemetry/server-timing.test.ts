/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaredServerTimingMode,
  parseServerTimingMode,
  SERVER_TIMING_VARIABLE,
  serverTimingRefusal,
} from './server-timing'

describe('parseServerTimingMode', () => {
  test('unset, empty or blank means phases', () => {
    expect(parseServerTimingMode({})).toBe('phases')
    expect(parseServerTimingMode({ SOVRIUM_SERVER_TIMING: '' })).toBe('phases')
    expect(parseServerTimingMode({ SOVRIUM_SERVER_TIMING: '   ' })).toBe('phases')
  })

  test('each of the three values is read as written, surrounding spaces ignored', () => {
    expect(parseServerTimingMode({ SOVRIUM_SERVER_TIMING: 'phases' })).toBe('phases')
    expect(parseServerTimingMode({ SOVRIUM_SERVER_TIMING: 'detail' })).toBe('detail')
    expect(parseServerTimingMode({ SOVRIUM_SERVER_TIMING: ' off ' })).toBe('off')
  })

  test('any other value refuses the start, naming the variable and the three values', () => {
    expect(() => parseServerTimingMode({ SOVRIUM_SERVER_TIMING: 'verbose' })).toThrow(
      new RegExp(SERVER_TIMING_VARIABLE)
    )
    const refusal = serverTimingRefusal('verbose') ?? ''
    expect(refusal).toContain('phases')
    expect(refusal).toContain('detail')
    expect(refusal).toContain('off')
  })

  test('values are case-sensitive: an upper-case spelling is refused', () => {
    expect(serverTimingRefusal('OFF')).toBeDefined()
  })
})

describe('serverTimingRefusal', () => {
  test('no refusal for an accepted or absent value', () => {
    expect(serverTimingRefusal(undefined)).toBeUndefined()
    expect(serverTimingRefusal('')).toBeUndefined()
    expect(serverTimingRefusal('detail')).toBeUndefined()
  })
})

describe('declaredServerTimingMode', () => {
  test('never throws: a refused value reads as the default', () => {
    expect(declaredServerTimingMode({ SOVRIUM_SERVER_TIMING: 'verbose' })).toBe('phases')
    expect(declaredServerTimingMode({ SOVRIUM_SERVER_TIMING: 'off' })).toBe('off')
  })
})
