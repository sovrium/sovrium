/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { parseEcoIndexHeader, gradeBytes, DEFAULT_ECO_INDEX_HEADER } from './eco-index-header'

describe('parseEcoIndexHeader', () => {
  test('defaults to on (eco-aligned)', () => {
    expect(parseEcoIndexHeader({})).toBe('on')
    expect(DEFAULT_ECO_INDEX_HEADER).toBe('on')
  })

  test('off only when explicitly off (case-insensitive)', () => {
    expect(parseEcoIndexHeader({ ECO_INDEX_HEADER: 'off' })).toBe('off')
    expect(parseEcoIndexHeader({ ECO_INDEX_HEADER: 'OFF' })).toBe('off')
    expect(parseEcoIndexHeader({ ECO_INDEX_HEADER: '  off  ' })).toBe('off')
  })

  test('an unset or empty value keeps the default (opt-out only)', () => {
    expect(parseEcoIndexHeader({ ECO_INDEX_HEADER: 'on' })).toBe('on')
    expect(parseEcoIndexHeader({ ECO_INDEX_HEADER: '' })).toBe('on')
    expect(parseEcoIndexHeader({})).toBe('on')
  })

  // `disabled` / `auto` must not leave the header on, or an operator who
  // means to stop emitting it keeps emitting it on every response.
  test('throws on a set-but-unrecognised value instead of reading it as on', () => {
    expect(() => parseEcoIndexHeader({ ECO_INDEX_HEADER: 'disabled' })).toThrow(
      /Invalid ECO_INDEX_HEADER: expected "on" or "off", got "disabled"/
    )
    expect(() => parseEcoIndexHeader({ ECO_INDEX_HEADER: 'auto' })).toThrow(/ECO_INDEX_HEADER/)
  })
})

describe('gradeBytes', () => {
  test('graders progress A → G monotonically as bytes grow', () => {
    expect(gradeBytes(0)).toBe('A')
    expect(gradeBytes(100)).toBe('A')
    // Beyond the largest threshold falls through to G
    expect(gradeBytes(1_000_000)).toBe('G')
  })
})
