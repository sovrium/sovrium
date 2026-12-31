/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { speechFileName } from './speech-file-name'

describe('speechFileName', () => {
  test('renames a browser .weba recording to .webm for audio/webm', () => {
    expect(speechFileName('recording-1790000000000.weba', 'audio/webm')).toBe(
      'recording-1790000000000.webm'
    )
  })

  test('ignores content-type parameters', () => {
    expect(speechFileName('note.weba', 'audio/webm;codecs=opus')).toBe('note.webm')
  })

  test.each([
    ['audio/mp4', 'memo.mp4', 'memo.m4a'],
    ['audio/mpeg', 'memo.mpga', 'memo.mp3'],
    ['audio/ogg', 'memo.oga', 'memo.ogg'],
    ['audio/wav', 'memo.wave', 'memo.wav'],
    ['audio/x-m4a', 'memo.mp4', 'memo.m4a'],
    ['audio/x-wav', 'memo.wave', 'memo.wav'],
    ['audio/mp3', 'memo.mpga', 'memo.mp3'],
    ['AUDIO/WEBM', 'memo.weba', 'memo.webm'],
  ])('maps %s to its extension', (mimeType, input, expected) => {
    expect(speechFileName(input, mimeType)).toBe(expected)
  })

  test('adds an extension to a name that has none', () => {
    expect(speechFileName('recording', 'audio/webm')).toBe('recording.webm')
  })

  test('keeps inner dots of the base name', () => {
    expect(speechFileName('minutes.2026.weba', 'audio/webm')).toBe('minutes.2026.webm')
  })

  test('leaves the name unchanged for an unknown type', () => {
    expect(speechFileName('clip.xyz', 'application/octet-stream')).toBe('clip.xyz')
    expect(speechFileName('clip.weba', '')).toBe('clip.weba')
  })

  test('keeps a leading-dot name as the base', () => {
    expect(speechFileName('.weba', 'audio/webm')).toBe('.weba.webm')
  })
})
