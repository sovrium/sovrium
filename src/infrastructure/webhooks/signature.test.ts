/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { generateSignature, verifySignature } from './signature'

describe('webhook signature', () => {
  const secret = 'test-webhook-secret-key'
  const payload = '{"event":"record.created","data":{"id":"123"}}'

  describe('generateSignature', () => {
    test('produces sha256= prefixed hex string', async () => {
      const sig = await generateSignature(payload, secret)
      expect(sig).toStartWith('sha256=')
      expect(sig.slice(7)).toMatch(/^[0-9a-f]{64}$/)
    })

    test('is deterministic for same payload and secret', async () => {
      const sig1 = await generateSignature(payload, secret)
      const sig2 = await generateSignature(payload, secret)
      expect(sig1).toBe(sig2)
    })

    test('produces different signatures for different payloads', async () => {
      const sig1 = await generateSignature('payload-a', secret)
      const sig2 = await generateSignature('payload-b', secret)
      expect(sig1).not.toBe(sig2)
    })

    test('produces different signatures for different secrets', async () => {
      const sig1 = await generateSignature(payload, 'secret-a')
      const sig2 = await generateSignature(payload, 'secret-b')
      expect(sig1).not.toBe(sig2)
    })
  })

  describe('verifySignature', () => {
    test('returns true for matching signature', async () => {
      const sig = await generateSignature(payload, secret)
      const valid = await verifySignature(payload, sig, secret)
      expect(valid).toBe(true)
    })

    test('returns false for wrong secret', async () => {
      const sig = await generateSignature(payload, secret)
      const valid = await verifySignature(payload, sig, 'wrong-secret')
      expect(valid).toBe(false)
    })

    test('returns false for tampered payload', async () => {
      const sig = await generateSignature(payload, secret)
      const valid = await verifySignature('tampered-payload', sig, secret)
      expect(valid).toBe(false)
    })

    test('returns false for tampered signature', async () => {
      const sig = await generateSignature(payload, secret)
      const tampered = sig.slice(0, -1) + (sig.endsWith('0') ? '1' : '0')
      const valid = await verifySignature(payload, tampered, secret)
      expect(valid).toBe(false)
    })

    test('returns false for different-length signature', async () => {
      const valid = await verifySignature(payload, 'sha256=short', secret)
      expect(valid).toBe(false)
    })

    test('returns false for empty signature', async () => {
      const valid = await verifySignature(payload, '', secret)
      expect(valid).toBe(false)
    })
  })
})
