/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isNativeHttpLoopbackOrigin, oauthApplicationTypeFor } from './oauth-loopback'

describe('isNativeHttpLoopbackOrigin', () => {
  test.each(['http://localhost:3000', 'http://127.0.0.1:9098', 'http://[::1]:5005'])(
    'accepts the http loopback origin %s',
    (origin) => {
      expect(isNativeHttpLoopbackOrigin(origin)).toBe(true)
    }
  )

  test('accepts a loopback host on any port, including the default', () => {
    expect(isNativeHttpLoopbackOrigin('http://localhost')).toBe(true)
  })

  test('refuses https on a loopback host', () => {
    // Both halves of the test are load-bearing: a `native` client is refused
    // `https` on a loopback host, so a host-only test would mislabel an
    // `https://localhost` deployment.
    expect(isNativeHttpLoopbackOrigin('https://localhost:3000')).toBe(false)
  })

  test('refuses a host merely inside 127.0.0.0/8', () => {
    // RFC 8252 §7.3 names three spellings, and the authorization server
    // enforces that same list — a looser test would publish `native` for an
    // origin the server then refuses.
    expect(isNativeHttpLoopbackOrigin('http://127.0.0.2:3000')).toBe(false)
  })

  test.each(['http://app.example.com', 'https://app.example.com'])(
    'refuses the public origin %s',
    (origin) => {
      expect(isNativeHttpLoopbackOrigin(origin)).toBe(false)
    }
  )

  test('answers false for an unparseable origin, the conservative direction', () => {
    // `web` is the RFC default, so a wrong `web` states no more than the
    // default while a wrong `native` would invent a claim about an address
    // nobody could resolve.
    expect(isNativeHttpLoopbackOrigin('not a url')).toBe(false)
  })
})

describe('oauthApplicationTypeFor', () => {
  test('names the type the client must send', () => {
    expect(oauthApplicationTypeFor('http://localhost:3000')).toBe('native')
    expect(oauthApplicationTypeFor('https://app.example.com')).toBe('web')
  })
})
