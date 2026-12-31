/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { blankToUndefined } from './blank-text'

describe('blankToUndefined', () => {
  test('reads an absent, empty or whitespace-only value as unset', () => {
    expect(blankToUndefined(undefined)).toBeUndefined()
    expect(blankToUndefined('')).toBeUndefined()
    expect(blankToUndefined('  \t ')).toBeUndefined()
  })

  test('trims a value that holds text', () => {
    expect(blankToUndefined(' ollama ')).toBe('ollama')
    expect(blankToUndefined('0')).toBe('0')
  })
})
