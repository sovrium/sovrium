/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SentinelTokenInProductionError } from '@/application/ports/repositories/connections/connection-token-repository'
import {
  SENTINEL_ACCESS_TOKEN,
  SENTINEL_REFRESH_TOKEN,
} from '@/infrastructure/connections/sentinel-tokens'
import { checkSentinelGuard } from './connection-token-repository-live'

const publicDeployment = () => true
const strictlyLocalDeployment = () => false

describe('checkSentinelGuard (defense-in-depth)', () => {
  const baseInput = {
    connectionId: 'conn-1',
    userId: 'user-1',
  }

  describe('a deployment that refuses sentinels (public origin, proxy or NODE_ENV=production)', () => {
    const refuseSentinels = publicDeployment

    test('rejects the access-token sentinel literal', () => {
      const result = checkSentinelGuard({
        ...baseInput,
        accessToken: SENTINEL_ACCESS_TOKEN,
        refuseSentinels,
      })
      expect(result).toBeInstanceOf(SentinelTokenInProductionError)
      expect(result?._tag).toBe('SentinelTokenInProductionError')
      expect(result?.connectionId).toBe('conn-1')
      expect(result?.userId).toBe('user-1')
    })

    test('rejects any token ending in .signature-placeholder', () => {
      const result = checkSentinelGuard({
        ...baseInput,
        accessToken: 'eyJfoo.eyJbar.signature-placeholder',
        refuseSentinels,
      })
      expect(result).toBeInstanceOf(SentinelTokenInProductionError)
    })

    test('rejects refresh-token sentinel shape (it also ends in .signature-placeholder)', () => {
      // The guard checks the access-token field, but the sentinel detector
      // matches both access and refresh sentinels by suffix — confirms
      // the predicate is robust against either being passed in by mistake.
      const result = checkSentinelGuard({
        ...baseInput,
        accessToken: SENTINEL_REFRESH_TOKEN,
        refuseSentinels,
      })
      expect(result).toBeInstanceOf(SentinelTokenInProductionError)
    })

    test('allows a real (non-sentinel) access token on a public deployment', () => {
      const result = checkSentinelGuard({
        ...baseInput,
        accessToken: 'an-access-token-the-provider-issued-with-no-placeholder-suffix',
        refuseSentinels,
      })
      expect(result).toBeUndefined()
    })

    test('allows a JWT-shaped token whose signature is NOT the placeholder', () => {
      const result = checkSentinelGuard({
        ...baseInput,
        accessToken: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.real_signature_value_xyz',
        refuseSentinels,
      })
      expect(result).toBeUndefined()
    })
  })

  describe('a strictly local deployment (loopback origin, no proxy)', () => {
    const refuseSentinels = strictlyLocalDeployment

    test('allows the sentinel on a local deployment (seeder needs to write it)', () => {
      const result = checkSentinelGuard({
        ...baseInput,
        accessToken: SENTINEL_ACCESS_TOKEN,
        refuseSentinels,
      })
      expect(result).toBeUndefined()
    })

    test('allows real tokens on a local deployment', () => {
      const result = checkSentinelGuard({
        ...baseInput,
        accessToken: 'an-access-token-the-provider-issued',
        refuseSentinels,
      })
      expect(result).toBeUndefined()
    })

    test('allows arbitrary placeholder-suffixed tokens on a local deployment', () => {
      const result = checkSentinelGuard({
        ...baseInput,
        accessToken: 'foo.bar.signature-placeholder',
        refuseSentinels,
      })
      expect(result).toBeUndefined()
    })
  })

  describe('error metadata', () => {
    test('includes connectionId and userId for incident triage', () => {
      const result = checkSentinelGuard({
        connectionId: 'gh-oauth',
        userId: 'alice@example.com',
        accessToken: SENTINEL_ACCESS_TOKEN,
        refuseSentinels: () => true,
      })
      expect(result?.connectionId).toBe('gh-oauth')
      expect(result?.userId).toBe('alice@example.com')
    })
  })
})
