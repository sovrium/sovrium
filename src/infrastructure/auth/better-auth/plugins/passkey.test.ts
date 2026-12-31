/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { passkeyOriginOf } from './passkey'

describe('passkeyOriginOf', () => {
  test('keeps the bound loopback address as it is', () => {
    expect(passkeyOriginOf('http://localhost:57744')).toBe('http://localhost:57744')
    expect(passkeyOriginOf('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000')
  })

  test('reads a bind on every address as localhost on the bound port', () => {
    expect(passkeyOriginOf('http://0.0.0.0:3000')).toBe('http://localhost:3000')
    expect(passkeyOriginOf('http://:::3000')).toBe('http://localhost:3000')
    expect(passkeyOriginOf('http://[::]:8080')).toBe('http://localhost:8080')
  })

  test('drops a trailing path or slash, leaving the origin', () => {
    expect(passkeyOriginOf('https://app.example.com/')).toBe('https://app.example.com')
  })
})
