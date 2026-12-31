/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  avifSharingImageMessage,
  isAvifSharingImage,
  validateSharingImageFormat,
} from './sharing-image-validation'

describe('isAvifSharingImage', () => {
  test('detects an .avif path', () => {
    expect(isAvifSharingImage('https://cdn.example.com/og.avif')).toBe(true)
  })

  test('reads the path, not the query string or fragment', () => {
    expect(isAvifSharingImage('https://cdn.example.com/og.avif?v=3')).toBe(true)
    expect(isAvifSharingImage('https://cdn.example.com/og.AVIF#top')).toBe(true)
    expect(isAvifSharingImage('https://cdn.example.com/og.png?format=avif')).toBe(false)
  })

  test('accepts PNG, JPEG and WebP', () => {
    expect(isAvifSharingImage('https://cdn.example.com/og.png')).toBe(false)
    expect(isAvifSharingImage('https://cdn.example.com/og.jpg')).toBe(false)
    expect(isAvifSharingImage('https://cdn.example.com/og.webp')).toBe(false)
  })
})

describe('validateSharingImageFormat', () => {
  test('returns true for an accepted format', () => {
    expect(validateSharingImageFormat('openGraph.image')('https://x.example/a.png')).toBe(true)
  })

  test('names the key and the accepted formats on refusal', () => {
    const result = validateSharingImageFormat('twitter.image')('https://x.example/a.avif')
    expect(result).toBe(avifSharingImageMessage('twitter.image'))
    expect(result).toContain('twitter.image')
    expect(result).toContain('AVIF')
    expect(result).toContain('PNG')
    expect(result).toContain('JPEG')
    expect(result).toContain('WebP')
  })
})
