/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { destinationIdentifier } from './two-factor-attempt-keys'
import { keptDestination, verifiedAttemptId } from './two-factor-attempt-reader'

const SECRET = 'a-test-signing-secret-of-enough-length'

/** Signs `value` the way Better Auth signs a cookie: an HMAC digest, base64-encoded. */
const sign = async (value: string, secret: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const bytes = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))
  )
  return `${value}.${btoa(String.fromCharCode(...bytes))}`
}

describe('verifiedAttemptId', () => {
  test('returns the identifier a correctly signed value names', async () => {
    expect(await verifiedAttemptId(await sign('2fa-abc', SECRET), SECRET)).toBe('2fa-abc')
  })

  test('reads a value the cookie parser left URL-encoded', async () => {
    const encoded = encodeURIComponent(await sign('2fa-abc', SECRET))
    expect(await verifiedAttemptId(encoded, SECRET)).toBe('2fa-abc')
  })

  test('refuses a value signed with another secret', async () => {
    expect(await verifiedAttemptId(await sign('2fa-abc', 'another-secret'), SECRET)).toBeUndefined()
  })

  test('refuses a tampered identifier', async () => {
    const signed = await sign('2fa-abc', SECRET)
    expect(await verifiedAttemptId(signed.replace('2fa-abc', '2fa-xyz'), SECRET)).toBeUndefined()
  })

  test('refuses an unsigned value', async () => {
    expect(await verifiedAttemptId('2fa-abc', SECRET)).toBeUndefined()
    expect(await verifiedAttemptId('2fa-abc.short', SECRET)).toBeUndefined()
  })

  test('refuses a value whose URL escapes are malformed, without throwing', async () => {
    expect(await verifiedAttemptId('%E0%A4%A', SECRET)).toBeUndefined()
  })
})

describe('keptDestination', () => {
  const ID = '2fa-abc'
  const kept = (value: string) => [
    { identifier: ID, value: 'attempt' },
    { identifier: destinationIdentifier(ID), value },
  ]

  test('returns a same-origin path kept beside the attempt', () => {
    expect(keptDestination(kept('/staff-desk?tab=open'), ID)).toBe('/staff-desk?tab=open')
  })

  test('reads a kept value naming another site as no destination', () => {
    for (const value of [
      'https://evil.example/',
      '//evil.example/',
      '/\\evil.example',
      'javascript:alert(1)',
    ]) {
      expect(keptDestination(kept(value), ID)).toBeUndefined()
    }
  })

  test('reads no kept row, or one kept beside another attempt, as no destination', () => {
    expect(keptDestination([{ identifier: ID, value: 'attempt' }], ID)).toBeUndefined()
    expect(keptDestination(kept('/staff-desk'), '2fa-other')).toBeUndefined()
  })
})
