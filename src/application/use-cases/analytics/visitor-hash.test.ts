/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { VisitorSecret } from '../../ports/services/visitor-secret'
import { computeSessionHash, computeVisitorHash, visitorIdentifiers } from './visitor-hash'

/** A non-extractable signing key over 32 bytes of `fill`, as the port hands out. */
const keyOf = (fill: number): Promise<CryptoKey> =>
  crypto.subtle.importKey(
    'raw',
    new Uint8Array(32).fill(fill),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) Safari/605.1.15'

describe('computeVisitorHash', () => {
  test('keeps the identifier it gave for the same key and request', async () => {
    // Pinned: handing out a key must not move any identifier.
    expect(await computeVisitorHash(await keyOf(7), '2026-10-31', '203.0.113.17', SAFARI)).toBe(
      '2d5855532b6de4862c404dfe269d401d087b7f035a6668061a85dfae66be5fb1'
    )
  })

  test('is stable within a day for the same key and request', async () => {
    const first = await computeVisitorHash(await keyOf(7), '2026-10-31', '203.0.113.17', SAFARI)
    const second = await computeVisitorHash(await keyOf(7), '2026-10-31', '203.0.113.17', SAFARI)
    expect(first).toMatch(/^[a-f0-9]{64}$/)
    expect(second).toBe(first)
  })

  test('differs across keys for the same day and request', async () => {
    const one = await computeVisitorHash(await keyOf(7), '2026-10-31', '203.0.113.17', SAFARI)
    const other = await computeVisitorHash(await keyOf(8), '2026-10-31', '203.0.113.17', SAFARI)
    expect(other).not.toBe(one)
  })

  test('differs across days for the same key and request', async () => {
    const today = await computeVisitorHash(await keyOf(7), '2026-10-31', '203.0.113.17', SAFARI)
    const tomorrow = await computeVisitorHash(await keyOf(7), '2026-11-01', '203.0.113.17', SAFARI)
    expect(tomorrow).not.toBe(today)
  })

  test('differs across addresses and browsers', async () => {
    const base = await computeVisitorHash(await keyOf(7), '2026-10-31', '203.0.113.17', SAFARI)
    expect(await computeVisitorHash(await keyOf(7), '2026-10-31', '203.0.113.18', SAFARI)).not.toBe(
      base
    )
    expect(
      await computeVisitorHash(await keyOf(7), '2026-10-31', '203.0.113.17', 'curl/8')
    ).not.toBe(base)
  })
})

const sessionAt = (iso: string) => computeSessionHash('v', 30, 'UTC', new Date(iso))

describe('computeSessionHash', () => {
  test('groups instants of one window and splits the next', async () => {
    expect(await sessionAt('2026-10-31T10:01:00Z')).toBe(await sessionAt('2026-10-31T10:29:00Z'))
    expect(await sessionAt('2026-10-31T10:31:00Z')).not.toBe(
      await sessionAt('2026-10-31T10:29:00Z')
    )
  })
})

const REQUEST = {
  address: '203.0.113.17',
  userAgent: SAFARI,
  timeZone: 'UTC',
  profile: 'full' as const,
}
const withKey = (key: CryptoKey) =>
  Layer.succeed(VisitorSecret, { keyFor: () => Effect.succeed(key) })
const run = async (fill: number, request: Parameters<typeof visitorIdentifiers>[0] = REQUEST) =>
  Effect.runPromise(visitorIdentifiers(request).pipe(Effect.provide(withKey(await keyOf(fill)))))

describe('visitorIdentifiers', () => {
  test('keys the identifier with the key the service holds', async () => {
    const first = await run(1)
    expect(first.visitorHash).toMatch(/^[a-f0-9]{64}$/)
    expect(first.sessionHash).toMatch(/^[a-f0-9]{64}$/)
    expect((await run(1)).visitorHash).toBe(first.visitorHash)
    expect((await run(2)).visitorHash).not.toBe(first.visitorHash)
  })

  test('counts a network rather than an address under audience-only', async () => {
    const audience = { ...REQUEST, profile: 'audience-only' as const }
    const neighbour = await run(1, { ...audience, address: '203.0.113.201' })
    expect((await run(1, audience)).visitorHash).toBe(neighbour.visitorHash)
    const elsewhere = await run(1, { ...audience, address: '198.51.100.17' })
    expect(elsewhere.visitorHash).not.toBe(neighbour.visitorHash)
    const apart = await run(1, { ...REQUEST, address: '203.0.113.201' })
    expect((await run(1)).visitorHash).not.toBe(apart.visitorHash)
  })
})
