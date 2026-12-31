/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readDisplayLabel, readDisplayText } from './record-display-label'

describe('readDisplayText', () => {
  test('reads a to-one label', () => {
    expect(readDisplayText({ _display: { company: 'Harbor Studio' } }, 'company')).toBe(
      'Harbor Studio'
    )
  })

  test('joins a to-many label list', () => {
    expect(readDisplayText({ _display: { tags: ['Red', 'Blue'] } }, 'tags')).toBe('Red, Blue')
  })

  test('answers nothing when the field carries no label', () => {
    expect(readDisplayText({ company: 1 }, 'company')).toBeUndefined()
    expect(readDisplayLabel({ _display: {} }, 'company')).toBeUndefined()
  })
})
