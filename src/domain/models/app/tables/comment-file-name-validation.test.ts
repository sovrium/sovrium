/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isUnusableFileName } from './comment-file-name-validation'

describe('isUnusableFileName', () => {
  test('an empty name, blanks, or only dots name no file', () => {
    expect(isUnusableFileName('')).toBe(true)
    expect(isUnusableFileName('   ')).toBe(true)
    expect(isUnusableFileName('.')).toBe(true)
    expect(isUnusableFileName('..')).toBe(true)
    expect(isUnusableFileName('....')).toBe(true)
  })

  test('a control character makes a name unusable', () => {
    expect(isUnusableFileName('quote\n.pdf')).toBe(true)
    expect(isUnusableFileName('quote\t.pdf')).toBe(true)
    expect(isUnusableFileName('quote\u0000.pdf')).toBe(true)
    expect(isUnusableFileName('quote\u007f.pdf')).toBe(true)
  })

  test('an ordinary name is usable, dots and accents included', () => {
    expect(isUnusableFileName('quote-Q-2207.pdf')).toBe(false)
    expect(isUnusableFileName('.env.example')).toBe(false)
    expect(isUnusableFileName('reçu été.png')).toBe(false)
  })
})
