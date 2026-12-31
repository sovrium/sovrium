/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { appendToFlowList, flowValueStart, setFlowItem } from './yaml-flow-edit'

describe('appendToFlowList', () => {
  test('adds after the last item of a list on one line', () => {
    expect(appendToFlowList('o: [a, "b, c"] # kept', 3, ['d: e'])).toBe(
      'o: [a, "b, c", "d: e"] # kept'
    )
    expect(appendToFlowList('[]', 0, ['a'])).toBe('[a]')
    expect(appendToFlowList('[a]', 0, [])).toBe('[a]')
  })

  test('gives each item a line of its own in a list over several lines', () => {
    expect(appendToFlowList('[\n  a, # one\n  b # two\n]', 0, ['c', 'd'])).toBe(
      '[\n  a, # one\n  b, # two\n  c,\n  d\n]'
    )
    expect(appendToFlowList('[\n  a,\n  b,\n]', 0, ['c'])).toBe('[\n  a,\n  b,\n  c\n]')
  })

  test('answers undefined for a mapping', () => {
    expect(appendToFlowList('{ a: 1 }', 0, ['b'])).toBeUndefined()
  })
})

describe('flowValueStart', () => {
  test('finds the value of a key, quoted or not', () => {
    const line = `- { a: 1, "options": [x] }`
    expect(line.slice(flowValueStart(line, 2, 'options'))).toBe('[x] }')
    expect(flowValueStart(line, 2, 'b')).toBeUndefined()
  })
})

describe('setFlowItem', () => {
  test('replaces a value and adds a key, the rest as it was written', () => {
    expect(
      setFlowItem(`  - { 'id': 1,  "label": 'Old, one' } # kept`, { label: 'New', required: false })
    ).toBe(`  - { 'id': 1,  "label": New, required: false } # kept`)
  })

  test('takes a key out', () => {
    expect(setFlowItem('- { a: 1, b: 2 }', { b: undefined })).toBe('- { a: 1 }')
  })

  test('answers undefined for a line that is no item in brackets', () => {
    expect(setFlowItem('- name: a', { name: 'b' })).toBeUndefined()
  })
})
