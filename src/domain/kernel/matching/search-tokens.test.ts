/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tokenizeForSearch } from './search-tokens'

describe('tokenizeForSearch', () => {
  test('lower-cases, splits on non-word characters and drops stopwords and short tokens', () => {
    expect(tokenizeForSearch('The Quick-Brown fox, a DOG; is x here!')).toEqual([
      'quick',
      'brown',
      'fox',
      'dog',
      'here',
    ])
  })

  test('keeps duplicates in input order', () => {
    expect(tokenizeForSearch('setup Setup SETUP')).toEqual(['setup', 'setup', 'setup'])
  })

  test('normalizes to NFC, so a decomposed accent tokenizes like a composed one', () => {
    expect(tokenizeForSearch('café menu')).toEqual(tokenizeForSearch('café menu'))
  })

  test('has no tokens for a non-string', () => {
    expect(tokenizeForSearch(undefined as unknown as string)).toEqual([])
  })
})
