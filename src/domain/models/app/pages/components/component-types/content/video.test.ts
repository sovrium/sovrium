/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { VideoTypeLiteral, videoFields } from './video'

describe('VideoTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(VideoTypeLiteral)

  test('should accept "video"', () => {
    expect(decode('video')).toBe('video')
  })

  test('should reject other values', () => {
    expect(() => decode('audio')).toThrow()
  })
})

describe('videoFields', () => {
  test('decodes props, responsive and refuses an invalid responsive', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(videoFields))
    expect(
      decode({
        props: { src: '/media/demo.mp4' },
        responsive: { md: { props: { className: 'h-96' } } },
      })
    ).toEqual({
      props: { src: '/media/demo.mp4' },
      responsive: { md: { props: { className: 'h-96' } } },
    })
    expect(() => decode({ responsive: { md: 'wide' } })).toThrow('at ["responsive"]["md"]')
  })

  test('drops text content, which it does not carry', () => {
    expect(Schema.decodeUnknownSync(Schema.Struct(videoFields))({ content: 'Demo' })).toEqual({})
  })
})
