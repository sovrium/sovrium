/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AttachmentStateSchema, AttachmentTypeLiteral, attachmentFields } from './attachment'

describe('attachment', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(attachmentFields))

  test('the literal is attachment', () => {
    expect(Schema.decodeSync(AttachmentTypeLiteral)('attachment')).toBe('attachment')
  })

  test('name is required and non-empty', () => {
    expect(() => decode({})).toThrow()
    expect(() => decode({ name: '' })).toThrow()
    expect(decode({ name: 'a.pdf' }).name).toBe('a.pdf')
  })

  test('the five states, and nothing else', () => {
    const state = Schema.decodeUnknownSync(AttachmentStateSchema)
    for (const s of ['idle', 'uploading', 'processing', 'error', 'done'] as const)
      expect(state(s)).toBe(s)
    expect(() => state('failed')).toThrow()
  })

  test('the closed sets of media, size and orientation', () => {
    expect(
      decode({
        name: 'a.avif',
        media: 'image',
        src: '/a.avif',
        size: 'sm',
        orientation: 'vertical',
      }).orientation
    ).toBe('vertical')
    expect(() => decode({ name: 'a', media: 'video' })).toThrow()
    expect(() => decode({ name: 'a', size: 'lg' })).toThrow()
  })
})
