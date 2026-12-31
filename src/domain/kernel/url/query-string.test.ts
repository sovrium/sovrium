/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { appendQueryObject, encodeQueryObject } from './query-string'

describe('encodeQueryObject', () => {
  test('percent-encodes each value so it decodes back intact', () => {
    const encoded = encodeQueryObject({
      email: 'claire+devis@atelier.example',
      company: 'Dupont & Fils',
    })
    expect(encoded).toBe('email=claire%2Bdevis%40atelier.example&company=Dupont%20%26%20Fils')
    expect(new URLSearchParams(encoded).get('company')).toBe('Dupont & Fils')
  })

  test('repeats an array key and keeps literal numbers and booleans', () => {
    expect(encodeQueryObject({ status: ['a', 'b'], limit: 50, archived: false })).toBe(
      'status=a&status=b&limit=50&archived=false'
    )
  })

  test('skips values it cannot encode unambiguously', () => {
    expect(encodeQueryObject({ nested: { a: 1 }, none: null, ok: 'x' })).toBe('ok=x')
    expect(encodeQueryObject(undefined)).toBe('')
  })
})

describe('appendQueryObject', () => {
  test('appends after the url parameters and before the fragment', () => {
    expect(appendQueryObject('https://api.test/v1?version=2#top', { q: 'a b' })).toBe(
      'https://api.test/v1?version=2&q=a%20b#top'
    )
    expect(appendQueryObject('https://api.test/v1', { q: 1 })).toBe('https://api.test/v1?q=1')
  })

  test('leaves the url verbatim when there is nothing to add', () => {
    expect(appendQueryObject('https://api.test/v1?x={raw}', {})).toBe('https://api.test/v1?x={raw}')
  })
})
