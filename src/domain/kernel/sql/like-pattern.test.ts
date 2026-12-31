/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { likePatternOf } from './like-pattern'

describe('likePatternOf', () => {
  test('wraps the text in the wildcards its operator contributes', () => {
    expect(likePatternOf('contains', 'quay')).toBe('%quay%')
    expect(likePatternOf('startsWith', 'quay')).toBe('quay%')
    expect(likePatternOf('endsWith', 'quay')).toBe('%quay')
  })

  test('escapes the metacharacters of the text itself', () => {
    expect(likePatternOf('contains', '50%_off')).toBe('%50\\%\\_off%')
  })
})
