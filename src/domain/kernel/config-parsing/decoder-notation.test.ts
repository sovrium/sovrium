/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  decoderAtNotation,
  decoderPathToFindingPath,
  isPropertyNamesCheck,
} from './decoder-notation'

describe('decoderPathToFindingPath', () => {
  test('converts the decoder notation to the dotted finding path', () => {
    expect(decoderPathToFindingPath('["pages"][0]["meta"]["title"]')).toBe('pages[0].meta.title')
    expect(decoderPathToFindingPath('["name"]')).toBe('name')
  })
})

describe('decoderAtNotation', () => {
  test('should read the bracket path of an at-line and nothing from another line', () => {
    expect(decoderAtNotation('  at ["pages"][0]')).toBe('["pages"][0]')
    expect(decoderAtNotation('Expected string')).toBeUndefined()
  })
})

describe('isPropertyNamesCheck', () => {
  test('should recognise the property-names check by its representation id', () => {
    expect(isPropertyNamesCheck({ representation: { id: 'effect/schema/isPropertyNames' } })).toBe(
      true
    )
    expect(isPropertyNamesCheck({ representation: { id: 'effect/schema/isPattern' } })).toBe(false)
    expect(isPropertyNamesCheck(undefined)).toBe(false)
  })
})
