/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formDrawsMedia, formEmbedPlayerOf } from './form-media-service'

describe('formEmbedPlayerOf', () => {
  test("builds YouTube's no-cookie player from the id of each page shape", () => {
    const player = 'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE'
    for (const page of [
      'https://www.youtube.com/watch?v=M7lc1UVf-VE',
      'https://www.youtube.com/watch?v=M7lc1UVf-VE&t=42',
      'https://youtu.be/M7lc1UVf-VE',
      'https://www.youtube.com/shorts/M7lc1UVf-VE',
    ]) {
      expect(formEmbedPlayerOf(page)).toEqual({ provider: 'YouTube', player })
    }
  })

  test("builds Vimeo's do-not-track player from the id", () => {
    expect(formEmbedPlayerOf('https://vimeo.com/76979871')).toEqual({
      provider: 'Vimeo',
      player: 'https://player.vimeo.com/video/76979871?dnt=1',
    })
  })

  test('keeps nothing of the page but the id', () => {
    const built = formEmbedPlayerOf('https://www.youtube.com/watch?v=M7lc1UVf-VE&list=x#frag')
    expect(built?.player).toBe('https://www.youtube-nocookie.com/embed/M7lc1UVf-VE')
  })

  test('refuses another host, a lookalike, credentials, http and a malformed id', () => {
    for (const page of [
      'https://videos.example.org/watch?v=M7lc1UVf-VE',
      'https://www.youtube.com.example.org/watch?v=M7lc1UVf-VE',
      'https://youtube.com@example.org/watch?v=M7lc1UVf-VE',
      'https://user@www.youtube.com/watch?v=M7lc1UVf-VE',
      'http://www.youtube.com/watch?v=M7lc1UVf-VE',
      'https://www.youtube.com/watch?v=short',
      'https://www.youtube.com/watch?v=M7lc1UVf-V"',
      'https://vimeo.com/abc',
      'javascript:alert(1)',
      'not an address',
    ]) {
      expect(formEmbedPlayerOf(page)).toBeUndefined()
    }
  })
})

describe('formDrawsMedia', () => {
  test('is true only for a form one of whose fields or sections carries media', () => {
    expect(formDrawsMedia({ fields: [{}, { media: { type: 'image' } }] })).toBe(true)
    expect(formDrawsMedia({ fields: [{}, {}] })).toBe(false)
  })
})
