/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveBaseUrl } from './connection-base-url-service'

describe('resolveBaseUrl', () => {
  test('keeps a literal base URL', () => {
    expect(resolveBaseUrl(undefined, 'https://api.example.com', undefined)).toEqual({
      ok: true,
      url: 'https://api.example.com',
    })
  })
  test('resolves an environment reference', () => {
    expect(
      resolveBaseUrl({ API_URL: 'https://api.example.com' }, '$env.API_URL/v2', undefined)
    ).toEqual({ ok: true, url: 'https://api.example.com/v2' })
  })
  test('reads a field the stored token carries', () => {
    expect(
      resolveBaseUrl(undefined, '$token.instance_url/services', {
        instance_url: 'https://eu1.example.com',
      })
    ).toEqual({ ok: true, url: 'https://eu1.example.com/services' })
  })
  test('refuses a token field the stored token does not carry', () => {
    expect(resolveBaseUrl(undefined, '$token.instance_url', {})).toEqual({
      ok: false,
      error: 'the stored token carries no instance_url; reconnect the connection',
    })
  })
  test('reads an absent base URL as empty', () => {
    expect(resolveBaseUrl(undefined, undefined, undefined)).toEqual({ ok: true, url: '' })
  })
})
