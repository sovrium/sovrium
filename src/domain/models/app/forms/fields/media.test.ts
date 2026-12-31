/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import { FormMediaSchema } from './media'

const decode = Schema.decodeUnknownSync(FormMediaSchema)

describe('FormMediaSchema', () => {
  it('decodes a picture of this site and of an https address', () => {
    expect(decode({ type: 'image', src: '/menu/tagine.avif', alt: 'A lamb tagine' })).toEqual({
      type: 'image',
      src: '/menu/tagine.avif',
      alt: 'A lamb tagine',
    })
    expect(
      decode({ type: 'image', src: 'https://cdn.example.org/tagine.webp?v=2', alt: '' }).type
    ).toBe('image')
  })

  it('decodes a video with captions, a sound, a PDF of this site and the two embeds', () => {
    expect(
      decode({
        type: 'video',
        src: '/media/kitchen.mp4',
        title: 'In our kitchen',
        captions: '/media/kitchen.en.vtt',
      }).type
    ).toBe('video')
    expect(
      decode({ type: 'audio', src: '/media/welcome.mp3', title: 'A word from the chef' }).type
    ).toBe('audio')
    expect(
      decode({ type: 'pdf', src: '/menu/spring-menu.pdf', title: 'The spring menu' }).type
    ).toBe('pdf')
    for (const src of [
      'https://www.youtube.com/watch?v=M7lc1UVf-VE',
      'https://youtu.be/M7lc1UVf-VE',
      'https://www.youtube.com/shorts/M7lc1UVf-VE',
      'https://vimeo.com/76979871',
    ]) {
      expect(decode({ type: 'embed', src, title: 'Our chef cooks the tagine' }).type).toBe('embed')
    }
  })

  it.each([
    'javascript:alert(1)',
    'data:image/png;base64,iVBORw0KGgo=',
    'http://cdn.example.org/tagine.avif',
    '//cdn.example.org/tagine.avif',
    'menu/tagine.avif',
    '/menu/tagine.exe',
  ])('refuses a picture read from %s, quoting the address', (src) => {
    expect(() => decode({ type: 'image', src, alt: 'Tagine' })).toThrow(src)
  })

  it('refuses a video, a sound and captions of the wrong kind', () => {
    expect(() => decode({ type: 'video', src: '/media/kitchen.mov', title: 'Kitchen' })).toThrow(
      '/media/kitchen.mov'
    )
    expect(() => decode({ type: 'audio', src: '/media/welcome.mp4', title: 'Chef' })).toThrow(
      '/media/welcome.mp4'
    )
    expect(() =>
      decode({ type: 'video', src: '/media/kitchen.mp4', title: 'Kitchen', captions: '/c.srt' })
    ).toThrow('/c.srt')
  })

  it('refuses captions read from another site', () => {
    for (const captions of [
      'https://cdn.example.org/kitchen.en.vtt',
      '//cdn.example.org/kitchen.en.vtt',
    ]) {
      expect(() =>
        decode({ type: 'video', src: '/media/kitchen.mp4', title: 'Kitchen', captions })
      ).toThrow(captions)
    }
  })

  it('refuses a PDF read from another site', () => {
    expect(() =>
      decode({ type: 'pdf', src: 'https://files.example.org/menu.pdf', title: 'Menu' })
    ).toThrow('https://files.example.org/menu.pdf')
  })

  it.each([
    'https://www.youtube.com.example.org/watch?v=M7lc1UVf-VE',
    'https://youtube.com@example.org/watch?v=M7lc1UVf-VE',
    'https://www.youtube.com/watch?v=M7lc1UVf',
    'https://www.youtube.com/embed/M7lc1UVf-VE',
    'https://example.org/video/1',
    'https://vimeo.com/channels/staffpicks',
    'http://www.youtube.com/watch?v=M7lc1UVf-VE',
  ])('refuses an embed of %s, quoting it', (src) => {
    expect(() => decode({ type: 'embed', src, title: 'Video' })).toThrow(src)
  })

  it('refuses a video, a sound, a PDF or an embed without a title', () => {
    expect(() => decode({ type: 'video', src: '/media/kitchen.mp4' })).toThrow()
    expect(() =>
      decode({ type: 'embed', src: 'https://youtu.be/M7lc1UVf-VE', title: '' })
    ).toThrow()
  })

  it('refuses an unknown type', () => {
    expect(() => decode({ type: 'iframe', src: 'https://example.org' })).toThrow()
  })
})
