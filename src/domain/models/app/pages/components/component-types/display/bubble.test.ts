/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { cardFields } from '../layout/card'
import { BubbleAlignSchema, BubbleTypeLiteral, bubbleFields } from './bubble'

describe('bubble', () => {
  test('BubbleTypeLiteral decodes "bubble" and nothing else', () => {
    const decode = Schema.decodeUnknownSync(BubbleTypeLiteral)
    expect(decode('bubble')).toBe('bubble')
    expect(() => decode('speech-bubble')).toThrow()
  })

  test('carries the card keys minus variant and side, plus align', () => {
    expect(Object.keys(bubbleFields)).toEqual([
      'props',
      'classes',
      'content',
      'interactions',
      'responsive',
      'visibility',
      'i18n',
      'align',
      'linkPreviews',
    ])
    expect('variant' in bubbleFields).toBe(false)
    expect('side' in bubbleFields).toBe(false)
  })

  test('reuses the card definitions rather than redeclaring them', () => {
    expect(bubbleFields.content).toBe(cardFields.content)
    expect(bubbleFields.interactions).toBe(cardFields.interactions)
  })

  test('align takes start or end, and is optional', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(bubbleFields))
    expect(decode({ align: 'end' }).align).toBe('end')
    expect(decode({ align: 'start' }).align).toBe('start')
    expect(decode({}).align).toBeUndefined()
  })

  test('refuses the physical sides the card variant used', () => {
    const decode = Schema.decodeUnknownSync(BubbleAlignSchema)
    expect(() => decode('left')).toThrow()
    expect(() => decode('right')).toThrow()
  })

  test('linkPreviews is an opt-in boolean, off when absent', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(bubbleFields))
    expect(decode({ content: '$record.body', linkPreviews: true }).linkPreviews).toBe(true)
    expect(decode({}).linkPreviews).toBeUndefined()
    expect(() => decode({ linkPreviews: 'yes' })).toThrow()
  })
})
