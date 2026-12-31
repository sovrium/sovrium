/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { optionColor, optionLabel, optionValue } from './select-option'

describe('optionValue', () => {
  it('returns a bare string option as-is', () => {
    expect(optionValue('low')).toBe('low')
  })

  it('returns the object option value, never its label', () => {
    expect(optionValue({ value: 'low', label: 'Low' })).toBe('low')
  })

  it('is unaffected by a $t: label key', () => {
    expect(optionValue({ value: 'low', label: '$t:priorityLow' })).toBe('low')
  })

  it('is unaffected by a declared colour', () => {
    expect(optionValue({ value: 'low', color: '#FDE68A' })).toBe('low')
  })
})

describe('optionLabel', () => {
  it('returns a bare string option as-is', () => {
    expect(optionLabel('low')).toBe('low')
  })

  it('returns the explicit label when set', () => {
    expect(optionLabel({ value: 'low', label: 'Low' })).toBe('Low')
  })

  it('falls back to the value when no label is set', () => {
    expect(optionLabel({ value: 'low' })).toBe('low')
  })

  it('returns a $t: key unresolved, for the caller to resolve', () => {
    expect(optionLabel({ value: 'low', label: '$t:priorityLow' })).toBe('$t:priorityLow')
  })
})

describe('optionColor', () => {
  it('returns undefined for a bare string option', () => {
    expect(optionColor('low')).toBeUndefined()
  })

  it('returns undefined when the object option declares no colour', () => {
    expect(optionColor({ value: 'low', label: 'Low' })).toBeUndefined()
  })

  it('returns the declared hex verbatim, preserving its case', () => {
    expect(optionColor({ value: 'low', color: '#FDE68A' })).toBe('#FDE68A')
  })
})
