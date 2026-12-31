/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { saveStatusAfter, statusLineOf } from './sheet-save-status'
import { sheetWordsOf } from './sheet-words'

describe('the save status line', () => {
  test('says Saving… while a change is queued and Saved. once the last one is stored', () => {
    expect(saveStatusAfter('queued', 1)).toBe('saving')
    expect(saveStatusAfter('stored', 0)).toBe('saved')
    expect(saveStatusAfter('stored', 2)).toBe('saving')
  })

  test('empties when the last queued change is refused or fails', () => {
    expect(saveStatusAfter('refused', 0)).toBe('none')
    expect(saveStatusAfter('failed', 0)).toBe('none')
    expect(saveStatusAfter('refused', 1)).toBe('saving')
  })
})

describe('what the status line says', () => {
  const words = sheetWordsOf(undefined)

  test('a clean-up’s counts once it is saved, and the status’s word otherwise', () => {
    const counts = 'Saved. Duplicate rows removed: 2. Rows left: 4.'
    expect(statusLineOf('saved', counts, words)).toBe(counts)
    expect(statusLineOf('saving', counts, words)).toBe('Saving…')
    expect(statusLineOf('saved', undefined, words)).toBe('Saved.')
    expect(statusLineOf('none', counts, words)).toBe('')
  })
})
