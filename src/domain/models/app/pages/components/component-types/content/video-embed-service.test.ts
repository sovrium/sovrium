/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { videoEmbedUrlOf } from './video-embed-service'

describe('videoEmbedUrlOf', () => {
  test('a YouTube page opens the YouTube player, with its start second', () => {
    expect(videoEmbedUrlOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ', undefined)).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ'
    )
    expect(videoEmbedUrlOf('https://youtu.be/dQw4w9WgXcQ', 12.7)).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ?start=12'
    )
  })

  test('a Vimeo page opens the Vimeo player, with its start second', () => {
    expect(videoEmbedUrlOf('https://vimeo.com/76979871', undefined)).toBe(
      'https://player.vimeo.com/video/76979871'
    )
    expect(videoEmbedUrlOf('https://vimeo.com/76979871', 30)).toBe(
      'https://player.vimeo.com/video/76979871#t=30s'
    )
  })

  test('a video file, or no address, opens no player', () => {
    expect(videoEmbedUrlOf('/media/kiln.mp4', undefined)).toBeUndefined()
    expect(videoEmbedUrlOf('https://cdn.example.com/kiln.webm', 4)).toBeUndefined()
    expect(videoEmbedUrlOf(undefined, undefined)).toBeUndefined()
    expect(videoEmbedUrlOf('', undefined)).toBeUndefined()
  })
})
