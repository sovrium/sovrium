/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { openSigningSessionSeal, sealSigningSession } from './signing-session-seal'

const SIGNER = '6f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f'
const NOW = Date.parse('2026-11-03T10:00:00.000Z')

describe('signing session seal', () => {
  test('names its signer until it ends', () => {
    const sealed = sealSigningSession(SIGNER, NOW + 60_000)
    expect(openSigningSessionSeal(sealed, NOW)).toBe(SIGNER)
    expect(openSigningSessionSeal(sealed, NOW + 61_000)).toBeUndefined()
  })

  test('refuses a value whose signer or end was changed', () => {
    const [, expires, mac] = sealSigningSession(SIGNER, NOW + 60_000).split('.')
    const other = '00000000-0000-4000-8000-000000000000'
    expect(openSigningSessionSeal(`${other}.${expires}.${mac}`, NOW)).toBeUndefined()
    expect(
      openSigningSessionSeal(`${SIGNER}.${String(Number(expires) + 3600)}.${mac}`, NOW)
    ).toBeUndefined()
  })

  test('refuses anything that is not a sealed value', () => {
    expect(openSigningSessionSeal(undefined, NOW)).toBeUndefined()
    expect(openSigningSessionSeal('', NOW)).toBeUndefined()
    expect(openSigningSessionSeal('x'.repeat(43), NOW)).toBeUndefined()
    expect(openSigningSessionSeal(`${SIGNER}.1.`, NOW)).toBeUndefined()
  })
})
