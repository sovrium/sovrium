/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AudioTypeLiteral, audioFields } from './audio'

describe('AudioTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(AudioTypeLiteral)

  test('should accept "audio"', () => {
    expect(decode('audio')).toBe('audio')
  })

  test('should reject other values', () => {
    expect(() => decode('video')).toThrow()
  })
})

describe('audioFields', () => {
  test('decodes props, visibility and refuses an invalid visibility', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(audioFields))
    expect(
      decode({
        props: { src: '/media/intro.mp3', controls: true },
        visibility: { when: 'authenticated' },
      })
    ).toEqual({
      props: { src: '/media/intro.mp3', controls: true },
      visibility: { when: 'authenticated' },
    })
    expect(() => decode({ visibility: { when: 'sometimes' } })).toThrow('at ["visibility"]["when"]')
  })

  test('drops text content, which it does not carry', () => {
    expect(Schema.decodeUnknownSync(Schema.Struct(audioFields))({ content: 'Intro' })).toEqual({})
  })
})
