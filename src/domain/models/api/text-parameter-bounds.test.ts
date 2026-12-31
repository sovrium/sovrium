/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  recordBoundsRefusal,
  textParameterRefusal,
  textParametersRefusal,
} from './text-parameter-bounds'

/** A query holding a 201-character `tag` and `q`. */
const read = (parameter: string) =>
  (({ tag: 't'.repeat(201), q: 'q'.repeat(201) }) as Record<string, string>)[parameter]

describe('textParameterRefusal', () => {
  test('refuses a text one past the limit, naming the parameter and the limit', () => {
    expect(textParameterRefusal('q', 'x'.repeat(201), 200)).toBe(
      'Invalid q: at most 200 characters.'
    )
    expect(textParameterRefusal('q', 'x'.repeat(200), 200)).toBeUndefined()
    expect(textParameterRefusal('q', undefined, 200)).toBeUndefined()
  })
})

describe('textParametersRefusal', () => {
  test('answers the first parameter over its bound, in the order given', () => {
    expect(textParametersRefusal(read, { q: 200, tag: 200 })).toContain('Invalid q')
    expect(textParametersRefusal(read, { tag: 200, q: 200 })).toContain('Invalid tag')
    expect(textParametersRefusal(read, { q: 500, tag: 500 })).toBeUndefined()
  })
})

describe('recordBoundsRefusal', () => {
  test('reads the string values of a query record, ignoring the rest', () => {
    expect(recordBoundsRefusal({ search: 's'.repeat(201) }, { search: 200 })).toContain('search')
    expect(recordBoundsRefusal({ search: 42, tag: ['x'] }, { search: 200, tag: 1 })).toBeUndefined()
  })
})
