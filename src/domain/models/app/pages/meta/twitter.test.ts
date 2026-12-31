/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TwitterCardTypeSchema, TwitterUsernameSchema, TwitterCardSchema } from './twitter'

describe('TwitterCardTypeSchema', () => {
  const decode = Schema.decodeUnknownSync(TwitterCardTypeSchema)

  test('should accept valid card types', () => {
    expect(decode('summary')).toBe('summary')
    expect(decode('summary_large_image')).toBe('summary_large_image')
    expect(decode('app')).toBe('app')
    expect(decode('player')).toBe('player')
  })

  test('should reject invalid card type', () => {
    expect(() => decode('large')).toThrow()
    expect(() => decode('photo')).toThrow()
  })
})

describe('TwitterUsernameSchema', () => {
  const decode = Schema.decodeUnknownSync(TwitterUsernameSchema)

  test('should accept valid Twitter usernames', () => {
    expect(decode('@mysite')).toBe('@mysite')
    expect(decode('@johndoe')).toBe('@johndoe')
    expect(decode('@user_123')).toBe('@user_123')
  })

  test('should reject usernames without @', () => {
    expect(() => decode('mysite')).toThrow()
  })

  test('should reject usernames with invalid characters', () => {
    expect(() => decode('@my-site')).toThrow()
    expect(() => decode('@my site')).toThrow()
  })
})

describe('TwitterCardSchema', () => {
  const decode = Schema.decodeUnknownSync(TwitterCardSchema)

  test('should accept minimal Twitter Card (card type only)', () => {
    const result = decode({ card: 'summary' })
    expect(result.card).toBe('summary')
  })

  test('should accept full Twitter Card', () => {
    const result = decode({
      card: 'summary_large_image',
      title: 'My Page Title',
      description: 'Page description for Twitter sharing',
      image: 'https://example.com/image.png',
      imageAlt: 'Description of image',
      site: '@mysite',
      creator: '@johndoe',
    })
    expect(result.title).toBe('My Page Title')
    expect(result.site).toBe('@mysite')
  })

  test('should reject title exceeding 70 characters', () => {
    expect(() => decode({ card: 'summary', title: 'x'.repeat(71) })).toThrow()
  })

  test('should reject description exceeding 200 characters', () => {
    expect(() => decode({ card: 'summary', description: 'x'.repeat(201) })).toThrow()
  })

  test('should accept player card with dimensions', () => {
    const result = decode({
      card: 'player',
      player: 'https://example.com/player',
      playerWidth: 640,
      playerHeight: 480,
    })
    expect(result.playerWidth).toBe(640)
    expect(result.playerHeight).toBe(480)
  })

  test('should reject non-positive player dimensions', () => {
    expect(() => decode({ card: 'player', playerWidth: 0 })).toThrow()
    expect(() => decode({ card: 'player', playerHeight: -1 })).toThrow()
  })
})
