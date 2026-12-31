/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { computerFolderProp, computerPathProp, MAX_COMPUTER_PATH_LENGTH } from './folder'

const folder = Schema.decodeUnknownSync(computerFolderProp('The folder.'))
const path = Schema.decodeUnknownSync(computerPathProp('The file.'))

describe('computerFolderProp', () => {
  test('should accept lower-kebab names of 1 to 63 characters', () => {
    expect(folder('quotes')).toBe('quotes')
    expect(folder('bank-statements-2026')).toBe('bank-statements-2026')
    expect(folder(`a${'b'.repeat(62)}`)).toHaveLength(63)
  })

  test('should refuse a path, upper case, a leading digit or a template, saying the rule', () => {
    for (const refused of [
      'quotes/2026',
      'C:\\Quotes',
      'Quotes',
      '2026-quotes',
      '{{trigger.data.folder}}',
      '',
      `a${'b'.repeat(63)}`,
    ]) {
      expect(() => folder(refused)).toThrow(/starts with a letter/)
    }
  })
})

describe('computerPathProp', () => {
  test('should accept a relative path and a template', () => {
    expect(path('acme/quote-1042.pdf')).toBe('acme/quote-1042.pdf')
    expect(path('{{trigger.data.customer}}/quote.pdf')).toBe('{{trigger.data.customer}}/quote.pdf')
  })

  test('should refuse an empty path and one over the length limit', () => {
    expect(() => path('')).toThrow()
    expect(() => path('a'.repeat(MAX_COMPUTER_PATH_LENGTH + 1))).toThrow()
  })
})
