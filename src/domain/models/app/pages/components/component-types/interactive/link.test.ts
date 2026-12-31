/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LinkTypeLiteral, linkFields } from './link'

describe('link', () => {
  test('LinkTypeLiteral decodes "link"', () => {
    const decode = Schema.decodeUnknownSync(LinkTypeLiteral)
    expect(decode('link')).toBe('link')
  })

  test('LinkTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(LinkTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes content, i18n and refuses an invalid content', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(linkFields))
    expect(decode({ content: 'Docs', i18n: { 'fr-FR': { content: 'Documentation' } } })).toEqual({
      content: 'Docs',
      i18n: { 'fr-FR': { content: 'Documentation' } },
    })
    expect(() => decode({ content: 3 })).toThrow('at ["content"]')
  })

  test('linkFields contains props from spread modules', () => {
    expect('props' in linkFields).toBe(true)
    expect('content' in linkFields).toBe(true)
    expect('action' in linkFields).toBe(true)
  })
})
