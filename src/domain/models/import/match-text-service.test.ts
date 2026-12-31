/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readMatchText } from './match-text-service'

const read = (text: string) => readMatchText(text, Bun.YAML)

describe('readMatchText', () => {
  test('reads the words of a file', () => {
    expect(read('words:\n  contacts:\n    fields:\n      phone: [mobile]\n')).toEqual({
      file: { words: { contacts: { fields: { phone: ['mobile'] } } } },
    })
  })

  test('an empty file, or one of comments alone, declares nothing', () => {
    expect(read('')).toEqual({ file: {} })
    expect(read('# nothing yet\n')).toEqual({ file: {} })
  })

  test('names a key the file does not have, and the one it is close to', () => {
    expect(read('word:\n  contacts: {}\n')).toEqual({
      errors: ['  word is not a key of this file.', "    Did you mean 'words'?"],
    })
  })

  test('says why a text that is no YAML cannot be read', () => {
    const outcome = read('words: [this is, not: a list of words')
    expect('errors' in outcome && outcome.errors.length).toBe(1)
  })
})
