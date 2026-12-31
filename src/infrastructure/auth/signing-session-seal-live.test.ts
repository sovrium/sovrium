/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { SigningSessionSeal } from '@/application/ports/services/signing-session-seal'
import { openSigningSessionSeal, sealSigningSession } from './signing-session-seal'
import { SigningSessionSealLive } from './signing-session-seal-live'

const SIGNER = '6f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f'
const NOW = Date.parse('2026-11-03T10:00:00.000Z')

const throughPort = <A>(program: Effect.Effect<A, never, SigningSessionSeal>): A =>
  Effect.runSync(Effect.provide(program, SigningSessionSealLive))

describe('SigningSessionSealLive', () => {
  test('a value it seals opens to its signer until it ends', () => {
    const sealed = throughPort(SigningSessionSeal.use((seal) => seal.seal(SIGNER, NOW + 60_000)))
    expect(throughPort(SigningSessionSeal.use((seal) => seal.open(sealed, NOW)))).toBe(SIGNER)
    expect(
      throughPort(SigningSessionSeal.use((seal) => seal.open(sealed, NOW + 61_000)))
    ).toBeUndefined()
  })

  test('seals the same bytes as the module it adapts, so a cookie sealed before still opens', () => {
    const sealed = throughPort(SigningSessionSeal.use((seal) => seal.seal(SIGNER, NOW + 60_000)))
    expect(sealed).toBe(sealSigningSession(SIGNER, NOW + 60_000))
    const before = sealSigningSession(SIGNER, NOW + 60_000)
    expect(throughPort(SigningSessionSeal.use((seal) => seal.open(before, NOW)))).toBe(
      openSigningSessionSeal(before, NOW)
    )
  })

  test('opens nothing from an absent or tampered value', () => {
    expect(throughPort(SigningSessionSeal.use((seal) => seal.open(undefined, NOW)))).toBeUndefined()
    const [, expires, mac] = sealSigningSession(SIGNER, NOW + 60_000).split('.')
    expect(
      throughPort(SigningSessionSeal.use((seal) => seal.open(`other.${expires}.${mac}`, NOW)))
    ).toBeUndefined()
  })
})
