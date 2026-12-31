/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withoutEntries } from './yaml-without-entries'

const without = (text: string, ...places: readonly (readonly (string | number)[])[]) =>
  withoutEntries(text, () => places)

describe('withoutEntries', () => {
  test('an item and a key leave, what stands beside them keeps its bytes', () => {
    const text = `list:\n  - { field: a } # first\n  - { field: b }\ndata:\n  a: ''\n  b: false # kept\n`
    expect(without(text, ['list', 0], ['data', 'a'])).toBe(
      `list:\n  - { field: b }\ndata:\n  b: false # kept\n`
    )
  })

  test('a key with a body leaves whole', () => {
    expect(without(`a:\n  x:\n    - 1\n    - 2\n  y: 3\n`, ['a', 'x'])).toBe(`a:\n  y: 3\n`)
  })

  test('the first key of an item hands its marker to the next one', () => {
    const next = without(
      `items:\n  - a: 1\n    b: 2\n    c: 3\n`,
      ['items', 0, 'a'],
      ['items', 0, 'b']
    )
    expect(next).toBe(`items:\n  - c: 3\n`)
  })

  test('entries written in brackets leave them, and the rest reads the same', () => {
    const text = `watch: [a, b]\ndata: { a: 1, b: 2 }\n`
    const next = without(text, ['watch', 0], ['data', 'a']) ?? ''
    expect(Bun.YAML.parse(next)).toEqual({ watch: ['b'], data: { b: 2 } })
  })

  test('a place that is not there changes nothing', () => {
    expect(without(`a:\n  - 1\n`, ['a', 0], ['b', 'c'])).toBeUndefined()
    expect(withoutEntries('a: 1\n', () => undefined)).toBeUndefined()
  })
})
