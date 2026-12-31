/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOAuthList } from './oauth-server-repository-live'

describe('decodeOAuthList', () => {
  test('keeps an array as PostgreSQL returns it', () => {
    expect(decodeOAuthList(['http://127.0.0.1:33418/callback', 'openid'])).toEqual([
      'http://127.0.0.1:33418/callback',
      'openid',
    ])
  })

  test('reads a list stored as JSON text once (one decode left)', () => {
    expect(decodeOAuthList('["openid","profile"]')).toEqual(['openid', 'profile'])
  })

  test('reads the twice-encoded list SQLite stores, after the driver decoded it once', () => {
    const stored = JSON.stringify(JSON.stringify(['http://127.0.0.1:33418/callback']))
    const afterDriver: unknown = JSON.parse(stored)
    expect(typeof afterDriver).toBe('string')
    expect(decodeOAuthList(afterDriver)).toEqual(['http://127.0.0.1:33418/callback'])
  })

  test('reads a string that is not JSON as an empty list, without throwing', () => {
    expect(decodeOAuthList('http://127.0.0.1:33418/callback')).toEqual([])
    expect(decodeOAuthList('[unterminated')).toEqual([])
  })

  test('reads JSON that is not an array, and a non-list value, as an empty list', () => {
    expect(decodeOAuthList('{"uri":"http://a.example"}')).toEqual([])
    expect(decodeOAuthList('"openid"')).toEqual([])
    expect(decodeOAuthList(null)).toEqual([])
    expect(decodeOAuthList(undefined)).toEqual([])
    expect(decodeOAuthList(42)).toEqual([])
  })

  test('drops every element that is not a string, in an array and in a decoded string', () => {
    expect(decodeOAuthList(['https://a.example/cb', { uri: 'x' }, 7, null])).toEqual([
      'https://a.example/cb',
    ])
    expect(decodeOAuthList('["https://a.example/cb",{"uri":"x"},7,null]')).toEqual([
      'https://a.example/cb',
    ])
  })
})
