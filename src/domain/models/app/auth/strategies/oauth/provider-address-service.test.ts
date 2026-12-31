/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  UNREACHABLE_ADDRESS_MESSAGE,
  unreachableAddressRefusal,
  PROVIDER_ADDRESS_RULES,
  isUnreachableAddress,
  providerBrandName,
  providerNeverProves,
  validateSocialProvidersProve,
} from './provider-address-service'
import { OAuthProviderSchema } from './providers'

describe('PROVIDER_ADDRESS_RULES', () => {
  test('classifies every provider the schema accepts, and nothing else', () => {
    // A provider added to the closed list without a classification fails here.
    expect(Object.keys(PROVIDER_ADDRESS_RULES).toSorted()).toEqual(
      [...OAuthProviderSchema.literals].toSorted()
    )
    for (const provider of OAuthProviderSchema.literals) {
      const rule = PROVIDER_ADDRESS_RULES[provider]
      expect(['verified-claim', 'never-proves']).toContain(rule.proof)
      expect(typeof rule.mayGiveNoAddress).toBe('boolean')
      expect(rule.name.length).toBeGreaterThan(0)
    }
  })

  test('the providers that never prove an address are exactly these six', () => {
    const never = OAuthProviderSchema.literals.filter(providerNeverProves).toSorted()
    expect(never).toEqual(['atlassian', 'facebook', 'figma', 'notion', 'spotify', 'zoom'])
  })

  test('only X may answer without an address', () => {
    const noAddress = OAuthProviderSchema.literals.filter(
      (provider) => PROVIDER_ADDRESS_RULES[provider].mayGiveNoAddress
    )
    expect(noAddress).toEqual(['twitter'])
  })
})

describe('providerBrandName', () => {
  test('names a provider as it writes itself', () => {
    expect(providerBrandName('github')).toBe('GitHub')
    expect(providerBrandName('gitlab')).toBe('GitLab')
    expect(providerBrandName('linkedin')).toBe('LinkedIn')
    expect(providerBrandName('twitter')).toBe('X')
  })

  test('leaves a name outside the list as given', () => {
    expect(providerBrandName('acme')).toBe('acme')
    expect(providerBrandName('toString')).toBe('toString')
  })
})

describe('isUnreachableAddress', () => {
  test('a missing, blank or domain-less address is unreachable', () => {
    for (const address of [undefined, null, 42, '', '   ', 'no-at-sign', '@example.com', 'a@']) {
      expect(isUnreachableAddress(address)).toBe(true)
    }
  })

  test('the auth library placeholder and any .invalid address are unreachable', () => {
    expect(isUnreachableAddress('1234567@twitter.placeholder.invalid')).toBe(true)
    expect(isUnreachableAddress('someone@X.Placeholder.INVALID')).toBe(true)
    expect(isUnreachableAddress('someone@placeholder.invalid.')).toBe(true)
  })

  test('an ordinary address is reachable', () => {
    expect(isUnreachableAddress('reader@club-lecture.example')).toBe(false)
    expect(isUnreachableAddress('relay@private-relay.example')).toBe(false)
    expect(isUnreachableAddress('someone@invalid-domain.example')).toBe(false)
  })
})

describe('unreachableAddressRefusal', () => {
  test('says the address cannot be reached, and nothing about an account', () => {
    expect(unreachableAddressRefusal('apprentie@atelier.invalid')).toBe(UNREACHABLE_ADDRESS_MESSAGE)
    expect(UNREACHABLE_ADDRESS_MESSAGE).not.toMatch(/account exists|already/i)
    expect(unreachableAddressRefusal('apprentie@atelier-marceau.example')).toBeUndefined()
  })
})

const withList = (providers: readonly string[]) => ({
  allowedEmailDomains: ['atelier-marceau.example'],
  strategies: [{ type: 'oauth', providers }],
})

describe('validateSocialProvidersProve', () => {
  test('refuses a provider that never proves beside the list, naming it and the list', () => {
    for (const provider of ['atlassian', 'figma', 'notion', 'spotify']) {
      const refusal = validateSocialProvidersProve(withList(['google', provider]))
      expect(refusal).toContain(`"${provider}"`)
      expect(refusal).toContain('allowedEmailDomains')
    }
  })

  test('accepts every proving provider beside the list', () => {
    const proving = OAuthProviderSchema.literals.filter(
      (provider) => !providerNeverProves(provider)
    )
    expect(validateSocialProvidersProve(withList(proving))).toBeUndefined()
  })

  test('accepts a never-proving provider without the list', () => {
    expect(
      validateSocialProvidersProve({ strategies: [{ type: 'oauth', providers: ['notion'] }] })
    ).toBeUndefined()
    expect(validateSocialProvidersProve(undefined)).toBeUndefined()
  })
})
