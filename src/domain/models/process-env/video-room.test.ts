/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseVideoRoomUrl, videoRoomAddress } from './video-room'

describe('parseVideoRoomUrl', () => {
  test('unset or blank is no service', () => {
    expect(parseVideoRoomUrl({})).toBeUndefined()
    expect(parseVideoRoomUrl({ VIDEO_ROOM_URL: '  ' })).toBeUndefined()
  })

  test('an https address is read without its trailing slash', () => {
    expect(parseVideoRoomUrl({ VIDEO_ROOM_URL: 'https://meet.example.org/' })).toBe(
      'https://meet.example.org'
    )
    expect(parseVideoRoomUrl({ VIDEO_ROOM_URL: 'https://meet.example.org/rooms' })).toBe(
      'https://meet.example.org/rooms'
    )
  })

  test('an http address on this host is read', () => {
    expect(parseVideoRoomUrl({ VIDEO_ROOM_URL: 'http://127.0.0.1:8443' })).toBe(
      'http://127.0.0.1:8443'
    )
    expect(parseVideoRoomUrl({ VIDEO_ROOM_URL: 'http://localhost:9000/x' })).toBe(
      'http://localhost:9000/x'
    )
  })

  test('another scheme, clear text off this host and userinfo refuse naming the variable', () => {
    for (const value of [
      'ftp://meet.example.org',
      'http://meet.example.org',
      'https://user:pass@meet.example.org',
      'https://meet.example.org/?room=1',
      'not a url',
    ]) {
      expect(() => parseVideoRoomUrl({ VIDEO_ROOM_URL: value })).toThrow(/VIDEO_ROOM_URL/)
    }
  })

  test('the refusal never quotes the value', () => {
    expect(() =>
      parseVideoRoomUrl({ VIDEO_ROOM_URL: 'https://u:secret@x-org.example' })
    ).not.toThrow(/secret/)
  })
})

describe('videoRoomAddress', () => {
  test('appends the room', () => {
    expect(videoRoomAddress('https://meet.example.org', 'sovrium-ab')).toBe(
      'https://meet.example.org/sovrium-ab'
    )
  })
})
