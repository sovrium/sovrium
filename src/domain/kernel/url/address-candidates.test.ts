/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { heldCandidates, withoutParserLead } from './address-candidates'
import { toSafeAssetUrl } from './asset-url-safety'

describe('withoutParserLead', () => {
  test('drops the spaces and controls the URL parser strips from the front', () => {
    expect(withoutParserLead(' \t\n\u0001javascript:x')).toBe('javascript:x')
    expect(withoutParserLead('/a b')).toBe('/a b')
    expect(withoutParserLead('')).toBe('')
  })
})

describe('heldCandidates', () => {
  test('holds each candidate on its own, keeping its descriptor', () => {
    expect(
      heldCandidates(
        '/a.png 1x, javascript:alert(1) 2x, https://cdn.test/b.png 3x',
        toSafeAssetUrl,
        (d) => d
      )
    ).toBe('/a.png 1x, https://cdn.test/b.png 3x')
  })

  test('is undefined when every candidate is refused', () => {
    expect(
      heldCandidates('data:image/png;base64,AAAA 1x', toSafeAssetUrl, (d) => d)
    ).toBeUndefined()
    expect(heldCandidates(' , ', toSafeAssetUrl, (d) => d)).toBeUndefined()
  })
})
