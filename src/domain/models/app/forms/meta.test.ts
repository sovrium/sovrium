/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormMetaSchema } from './meta'

describe('FormMetaSchema', () => {
  test('accepts a sharing card and the indexing switch', () => {
    const decoded = Schema.decodeSync(FormMetaSchema)({
      description: 'Ten questions, five minutes.',
      image: '/images/survey-card.png',
      imageAlt: 'A survey card beside a coffee cup',
      noindex: true,
    })
    expect(decoded.image).toBe('/images/survey-card.png')
    expect(decoded.noindex).toBe(true)
  })

  test('accepts an http(s) image address', () => {
    expect(
      Schema.decodeSync(FormMetaSchema)({ image: 'https://cdn.example.com/card.webp' }).image
    ).toBe('https://cdn.example.com/card.webp')
  })

  test('refuses an AVIF sharing image, naming meta.image', () => {
    expect(() =>
      Schema.decodeSync(FormMetaSchema)({ image: '/images/survey-card.avif?v=2' })
    ).toThrow(/meta\.image points at an AVIF file/)
  })

  test('refuses an image that is neither a site path nor an http(s) address', () => {
    for (const image of ['images/card.png', '//cdn.example.com/card.png', 'javascript:alert(1)']) {
      expect(() => Schema.decodeSync(FormMetaSchema)({ image })).toThrow()
    }
  })

  test('refuses a description over 160 characters', () => {
    expect(() => Schema.decodeSync(FormMetaSchema)({ description: 'x'.repeat(161) })).toThrow()
  })
})
