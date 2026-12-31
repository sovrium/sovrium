/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CustomHtmlTypeLiteral, customHtmlFields } from './custom-html'

describe('CustomHtmlTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(CustomHtmlTypeLiteral)

  test('should accept "customHTML"', () => {
    expect(decode('customHTML')).toBe('customHTML')
  })

  test('should reject other values', () => {
    expect(() => decode('html')).toThrow()
  })
})

describe('customHtmlFields', () => {
  test('decodes htmlSrc and refuses an invalid htmlSrc', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(customHtmlFields))
    expect(decode({ htmlSrc: './snippets/banner.html' })).toEqual({
      htmlSrc: './snippets/banner.html',
    })
    expect(() => decode({ htmlSrc: '/snippets/banner.html' })).toThrow('must stay inside the app')
    expect(() => decode({ htmlSrc: 42 })).toThrow('at ["htmlSrc"]')
  })

  test('should include htmlSrc field', () => {
    expect(customHtmlFields.htmlSrc).toBeDefined()
  })
})
