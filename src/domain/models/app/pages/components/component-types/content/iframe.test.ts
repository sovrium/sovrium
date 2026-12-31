/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { IframeTypeLiteral, iframeFields } from './iframe'

describe('IframeTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(IframeTypeLiteral)

  test('should accept "iframe"', () => {
    expect(decode('iframe')).toBe('iframe')
  })

  test('should reject other values', () => {
    expect(() => decode('embed')).toThrow()
  })
})

describe('iframeFields', () => {
  test('decodes props, responsive and refuses an invalid responsive', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(iframeFields))
    expect(
      decode({
        props: { src: 'https://example.com/embed' },
        responsive: { md: { props: { className: 'h-96' } } },
      })
    ).toEqual({
      props: { src: 'https://example.com/embed' },
      responsive: { md: { props: { className: 'h-96' } } },
    })
    expect(() => decode({ responsive: { md: 'tall' } })).toThrow('at ["responsive"]["md"]')
  })

  test('drops text content, which it does not carry', () => {
    expect(Schema.decodeUnknownSync(Schema.Struct(iframeFields))({ content: 'Embed' })).toEqual({})
  })
})
