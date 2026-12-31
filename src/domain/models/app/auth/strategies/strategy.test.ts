/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  EmailAndPasswordStrategySchema,
  MagicLinkStrategySchema,
  OAuthStrategySchema,
  AnonymousStrategySchema,
  PhoneStrategySchema,
  WalletStrategySchema,
  AuthStrategySchema,
  AuthStrategiesSchema,
} from '.'

describe('EmailAndPasswordStrategySchema', () => {
  describe('valid values', () => {
    test('should accept minimal strategy', () => {
      const input = { type: 'emailAndPassword' }
      const result = Schema.decodeUnknownSync(EmailAndPasswordStrategySchema)(input)
      expect(result.type).toBe('emailAndPassword')
    })

    test('should accept all optional properties', () => {
      const input = {
        type: 'emailAndPassword' as const,
        minPasswordLength: 12,
        requireEmailVerification: true,
        autoSignIn: false,
      }
      const result = Schema.decodeSync(EmailAndPasswordStrategySchema)(input)
      expect(result).toEqual(input)
    })

    test('should accept the floor of 8 and anything up to 128', () => {
      for (const minPasswordLength of [8, 12, 128]) {
        const input = { type: 'emailAndPassword', minPasswordLength }
        const result = Schema.decodeUnknownSync(EmailAndPasswordStrategySchema)(input)
        expect(result.minPasswordLength).toBe(minPasswordLength)
      }
    })
  })

  describe('invalid values', () => {
    test('should reject wrong type literal', () => {
      expect(() =>
        Schema.decodeUnknownSync(EmailAndPasswordStrategySchema)({ type: 'magicLink' })
      ).toThrow()
    })

    test('should reject minPasswordLength below the floor of 8, naming the floor', () => {
      for (const minPasswordLength of [6, 7]) {
        expect(() =>
          Schema.decodeSync(EmailAndPasswordStrategySchema)({
            type: 'emailAndPassword',
            minPasswordLength,
          })
        ).toThrow(/at least 8 characters/)
      }
    })

    test('should refuse the removed maxPasswordLength', () => {
      expect(() =>
        Schema.decodeUnknownSync(EmailAndPasswordStrategySchema)(
          { type: 'emailAndPassword', maxPasswordLength: 64 },
          { onExcessProperty: 'error' }
        )
      ).toThrow()
    })

    test('should reject minPasswordLength above 128', () => {
      expect(() =>
        Schema.decodeSync(EmailAndPasswordStrategySchema)({
          type: 'emailAndPassword',
          minPasswordLength: 129,
        })
      ).toThrow()
    })
  })
})

describe('MagicLinkStrategySchema', () => {
  describe('valid values', () => {
    test('should accept minimal strategy', () => {
      const input = { type: 'magicLink' }
      const result = Schema.decodeUnknownSync(MagicLinkStrategySchema)(input)
      expect(result.type).toBe('magicLink')
    })

    test('should refuse the removed expirationMinutes', () => {
      expect(() =>
        Schema.decodeUnknownSync(MagicLinkStrategySchema)(
          { type: 'magicLink', expirationMinutes: 30 },
          { onExcessProperty: 'error' }
        )
      ).toThrow()
    })
  })

  describe('invalid values', () => {
    test('should reject wrong type literal', () => {
      expect(() =>
        Schema.decodeUnknownSync(MagicLinkStrategySchema)({ type: 'emailAndPassword' })
      ).toThrow()
    })
  })
})

describe('OAuthStrategySchema', () => {
  describe('valid values', () => {
    test('should accept single provider', () => {
      const input = { type: 'oauth', providers: ['google'] }
      const result = Schema.decodeUnknownSync(OAuthStrategySchema)(input)
      expect(result.providers).toEqual(['google'])
    })

    test('should accept multiple providers', () => {
      const input = { type: 'oauth', providers: ['google', 'github', 'slack'] }
      const result = Schema.decodeUnknownSync(OAuthStrategySchema)(input)
      expect(result.providers).toHaveLength(3)
    })
  })

  describe('invalid values', () => {
    test('should reject empty providers array', () => {
      expect(() =>
        Schema.decodeUnknownSync(OAuthStrategySchema)({ type: 'oauth', providers: [] })
      ).toThrow()
    })

    test('should reject missing providers', () => {
      expect(() => Schema.decodeUnknownSync(OAuthStrategySchema)({ type: 'oauth' })).toThrow()
    })

    test('should reject invalid provider name', () => {
      expect(() =>
        Schema.decodeUnknownSync(OAuthStrategySchema)({ type: 'oauth', providers: ['unknown'] })
      ).toThrow()
    })
  })
})

describe('AnonymousStrategySchema', () => {
  const decode = Schema.decodeUnknownSync(AnonymousStrategySchema)

  test('should accept a guest role, with or without a retention', () => {
    expect(decode({ type: 'anonymous', role: 'guest' }).role).toBe('guest')
    expect(decode({ type: 'anonymous', role: 'guest', deleteAfter: '7d' }).deleteAfter).toBe('7d')
  })

  test('should require the role', () => {
    expect(() => decode({ type: 'anonymous' })).toThrow()
    expect(() => decode({ type: 'anonymous', role: '' })).toThrow()
  })

  test('should take the retention in whole days from 1d to 365d', () => {
    expect(() => decode({ type: 'anonymous', role: 'guest', deleteAfter: '12h' })).toThrow(
      /not a number of days/
    )
    expect(() => decode({ type: 'anonymous', role: 'guest', deleteAfter: '366d' })).toThrow(
      /outside 1d to 365d/
    )
    expect(decode({ type: 'anonymous', role: 'guest', deleteAfter: '365d' }).deleteAfter).toBe(
      '365d'
    )
  })
})

describe('PhoneStrategySchema', () => {
  const decode = Schema.decodeUnknownSync(PhoneStrategySchema)

  test('should accept the bare strategy and its options', () => {
    expect(decode({ type: 'phone' }).type).toBe('phone')
    expect(decode({ type: 'phone', allowSignUp: true }).allowSignUp).toBe(true)
  })

  test('should refuse the removed codeMinutes', () => {
    expect(() => decode({ type: 'phone', codeMinutes: 3 }, { onExcessProperty: 'error' })).toThrow()
  })
})

describe('AuthStrategySchema', () => {
  test('should discriminate emailAndPassword', () => {
    const input = { type: 'emailAndPassword', minPasswordLength: 10 }
    const result = Schema.decodeUnknownSync(AuthStrategySchema)(input)
    expect(result.type).toBe('emailAndPassword')
  })

  test('should discriminate magicLink', () => {
    const input = { type: 'magicLink' }
    const result = Schema.decodeUnknownSync(AuthStrategySchema)(input)
    expect(result.type).toBe('magicLink')
  })

  test('should discriminate oauth', () => {
    const input = { type: 'oauth', providers: ['github'] }
    const result = Schema.decodeUnknownSync(AuthStrategySchema)(input)
    expect(result.type).toBe('oauth')
  })

  test('should reject unknown type', () => {
    expect(() => Schema.decodeUnknownSync(AuthStrategySchema)({ type: 'passkey' })).toThrow()
  })
})

describe('AuthStrategiesSchema', () => {
  describe('valid values', () => {
    test('should accept single strategy', () => {
      const input = [{ type: 'emailAndPassword' }]
      const result = Schema.decodeUnknownSync(AuthStrategiesSchema)(input)
      expect(result).toHaveLength(1)
    })

    test('should accept an empty list (the auth block requires a strategy or an SSO provider)', () => {
      expect(Schema.decodeSync(AuthStrategiesSchema)([])).toEqual([])
    })

    test('should accept multiple different strategies', () => {
      const input = [
        { type: 'emailAndPassword' },
        { type: 'magicLink' },
        { type: 'oauth', providers: ['google'] },
      ]
      const result = Schema.decodeUnknownSync(AuthStrategiesSchema)(input)
      expect(result).toHaveLength(3)
    })
  })

  describe('invalid values', () => {
    test('should reject duplicate strategy types', () => {
      const input = [{ type: 'emailAndPassword' }, { type: 'emailAndPassword' }]
      expect(() => Schema.decodeUnknownSync(AuthStrategiesSchema)(input)).toThrow()
    })

    test('should reject duplicate oauth strategies', () => {
      const input = [
        { type: 'oauth', providers: ['google'] },
        { type: 'oauth', providers: ['github'] },
      ]
      expect(() => Schema.decodeUnknownSync(AuthStrategiesSchema)(input)).toThrow()
    })
  })
})

describe('WalletStrategySchema', () => {
  const decodeWallet = Schema.decodeUnknownSync(WalletStrategySchema)

  test('accepts one chain, both chains, chain ids and a sign-up setting', () => {
    expect(decodeWallet({ type: 'wallet', chains: ['solana'] })).toEqual({
      type: 'wallet',
      chains: ['solana'],
    })
    const both = {
      type: 'wallet' as const,
      chains: ['ethereum' as const, 'solana' as const],
      ethereumChainIds: [1, 10, 8453],
      allowSignUp: false,
    }
    expect(decodeWallet(both)).toEqual(both)
  })

  test('refuses an empty chain list and a chain listed twice', () => {
    expect(() => decodeWallet({ type: 'wallet', chains: [] })).toThrow(/no chain is listed/)
    expect(() => decodeWallet({ type: 'wallet', chains: ['ethereum', 'ethereum'] })).toThrow(
      /lists "ethereum" twice/
    )
  })

  test('refuses a chain it does not know', () => {
    expect(() => decodeWallet({ type: 'wallet', chains: ['bitcoin'] })).toThrow()
  })

  test('refuses a chain id that is not a positive whole number', () => {
    for (const id of [0, -1, 1.5]) {
      expect(() =>
        decodeWallet({ type: 'wallet', chains: ['ethereum'], ethereumChainIds: [id] })
      ).toThrow()
    }
  })

  test('accepts a chain id above 2^31, and refuses one past the largest safe integer as not an integer', () => {
    expect(
      decodeWallet({ type: 'wallet', chains: ['ethereum'], ethereumChainIds: [11_297_108_109] })
        .ethereumChainIds
    ).toEqual([11_297_108_109])
    expect(() =>
      decodeWallet({
        type: 'wallet',
        chains: ['ethereum'],
        ethereumChainIds: [Number.MAX_SAFE_INTEGER + 1],
      })
    ).toThrow(/Expected an integer/)
  })

  test('refuses Ethereum chain ids without ethereum among the chains', () => {
    expect(() =>
      decodeWallet({ type: 'wallet', chains: ['solana'], ethereumChainIds: [1] })
    ).toThrow(/ethereum is not in chains/)
  })

  test('is a member of the strategy union, once per list', () => {
    expect(Schema.decodeSync(AuthStrategySchema)({ type: 'wallet', chains: ['ethereum'] })).toEqual(
      { type: 'wallet', chains: ['ethereum'] }
    )
    expect(() =>
      Schema.decodeSync(AuthStrategiesSchema)([
        { type: 'wallet', chains: ['ethereum'] },
        { type: 'wallet', chains: ['solana'] },
      ])
    ).toThrow(/Duplicate strategy types/)
  })
})
