/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { openingFailure, PINNED_SSH_ALGORITHMS } from './ssh-command-session'

describe('the algorithms an ssh command offers', () => {
  test('offer no SHA-1 and no CBC cipher', () => {
    const offered = Object.values(PINNED_SSH_ALGORITHMS).flat() as readonly string[]
    expect(offered.length).toBeGreaterThan(0)
    for (const name of offered) {
      expect(name, name).not.toMatch(/sha1|cbc|^ssh-rsa$|^ssh-dss$|md5/)
    }
  })
})

/** An error as ssh2 raises it, with its level. */
const failed = (message: string, level: string) => Object.assign(new Error(message), { level })

describe('the failure of a connection that never became ready', () => {
  const host = {
    connection: 'archive-host',
    host: 'archive.example',
    port: 22,
    username: 'archiver',
    hostKeyFingerprint: 'SHA256:x',
  }
  const state = { hostKey: 'unchecked' as const, ready: false }

  test('a failed algorithm negotiation is unreachable, naming the connection', () => {
    for (const message of [
      'Handshake failed: no matching host key format',
      'Handshake failed: no matching key exchange algorithm',
      'Handshake failed: no matching C->S cipher',
    ]) {
      const failure = openingFailure(host, state, failed(message, 'handshake'), 30_000)
      expect(failure.kind, message).toBe('unreachable')
      expect(failure.message).toContain("'archive-host'")
      expect(failure.sent).toBe(false)
    }
  })

  test('a refused sign-in and a closed socket keep their own kinds', () => {
    expect(openingFailure(host, state, failed('denied', 'client-authentication'), 1).kind).toBe(
      'sign-in'
    )
    expect(openingFailure(host, state, failed('ECONNRESET', 'client-socket'), 1).kind).toBe(
      'connect'
    )
  })
})
