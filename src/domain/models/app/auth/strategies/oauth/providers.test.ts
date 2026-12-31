/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { OAuthProviderSchema } from './providers'

describe('OAuthProviderSchema', () => {
  describe('valid providers', () => {
    const validProviders = [
      'google',
      'github',
      'microsoft',
      'slack',
      'gitlab',
      'apple',
      'atlassian',
      'discord',
      'dropbox',
      'facebook',
      'figma',
      'kakao',
      'linkedin',
      'notion',
      'salesforce',
      'spotify',
      'twitch',
      'twitter',
      'zoom',
    ] as const

    test('should accept all valid providers', () => {
      for (const provider of validProviders) {
        const result = Schema.decodeSync(OAuthProviderSchema)(provider)
        expect(result).toBe(provider)
      }
    })
  })

  describe('invalid inputs', () => {
    test('should reject unknown provider', () => {
      expect(() => Schema.decodeUnknownSync(OAuthProviderSchema)('unknown-provider')).toThrow()
    })

    test('should reject number', () => {
      expect(() => Schema.decodeUnknownSync(OAuthProviderSchema)(123)).toThrow()
    })

    test('should reject null', () => {
      expect(() => Schema.decodeUnknownSync(OAuthProviderSchema)(null)).toThrow()
    })

    test('should reject a provider the auth library offers but the app may not name', () => {
      // Reddit, TikTok and Roblox give no address, and Bitbucket has no built-in
      // provider: none of them can make an account, so none is accepted.
      for (const provider of ['reddit', 'tiktok', 'roblox', 'bitbucket']) {
        expect(() => Schema.decodeUnknownSync(OAuthProviderSchema)(provider)).toThrow()
      }
    })
  })

  describe('schema metadata', () => {
    // Annotations are a plain string-keyed bag on the node.
    const annotations: Readonly<Record<string, unknown>> = OAuthProviderSchema.ast.annotations ?? {}

    test('should have title annotation', () => {
      expect(annotations['title']).toBe('OAuth Provider')
    })

    test('should have description annotation', () => {
      expect(annotations['description']).toBe('Supported OAuth providers for social login')
    })
  })
})
