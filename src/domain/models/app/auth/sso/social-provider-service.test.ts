/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isOauthSignInProviderOn,
  isSocialProviderOn,
  offSocialProviderWarnings,
  socialProvidersOn,
  socialProviderVariables,
  unsetSocialProviderVariables,
} from './social-provider-service'

const BOTH = { GOOGLE_CLIENT_ID: 'an-id', GOOGLE_CLIENT_SECRET: 'a-secret' }

describe('socialProviderVariables', () => {
  test('names the id and the secret after the provider, in upper case', () => {
    expect(socialProviderVariables('github')).toEqual(['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'])
  })
})

describe('isSocialProviderOn', () => {
  test('is on when both variables hold a value', () => {
    expect(isSocialProviderOn('google', BOTH)).toBe(true)
  })

  test('is off when neither variable is set', () => {
    expect(isSocialProviderOn('google', {})).toBe(false)
  })

  test('is off when a variable is empty', () => {
    expect(isSocialProviderOn('google', { ...BOTH, GOOGLE_CLIENT_ID: '' })).toBe(false)
  })

  test('is off when a variable holds only spaces', () => {
    expect(isSocialProviderOn('google', { ...BOTH, GOOGLE_CLIENT_SECRET: '   ' })).toBe(false)
  })

  test('is off when one of the pair is missing', () => {
    expect(isSocialProviderOn('google', { GOOGLE_CLIENT_ID: 'an-id' })).toBe(false)
    expect(isSocialProviderOn('google', { GOOGLE_CLIENT_SECRET: 'a-secret' })).toBe(false)
  })
})

describe('unsetSocialProviderVariables', () => {
  test('lists only the variables holding no value, id first', () => {
    expect(unsetSocialProviderVariables('google', {})).toEqual([
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
    ])
    expect(unsetSocialProviderVariables('google', { GOOGLE_CLIENT_ID: 'an-id' })).toEqual([
      'GOOGLE_CLIENT_SECRET',
    ])
    expect(unsetSocialProviderVariables('google', BOTH)).toEqual([])
  })
})

describe('socialProvidersOn', () => {
  test('keeps the providers that are on, in their declared order', () => {
    const env = { ...BOTH, GITHUB_CLIENT_ID: 'x', GITHUB_CLIENT_SECRET: ' ' }
    expect(socialProvidersOn(['github', 'google'], env)).toEqual(['google'])
  })
})

describe('offSocialProviderWarnings', () => {
  test('writes one line per off provider, naming its unset variables and never a value', () => {
    const env = { GOOGLE_CLIENT_ID: 'spec-google-client-id', GOOGLE_CLIENT_SECRET: '  ' }
    const lines = offSocialProviderWarnings(['google', 'apple'], {
      ...env,
      APPLE_CLIENT_ID: 'apple-id',
      APPLE_CLIENT_SECRET: 'apple-secret',
    })
    expect(lines).toEqual([
      'Social sign-in provider "google" is off: set GOOGLE_CLIENT_SECRET to turn it on.',
    ])
    expect(lines.join('\n')).not.toContain('spec-google-client-id')
  })

  test('names both variables when neither is set', () => {
    expect(offSocialProviderWarnings(['github'], {})).toEqual([
      'Social sign-in provider "github" is off: set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET to turn it on.',
    ])
  })
})

describe('isOauthSignInProviderOn', () => {
  const platformOn = { id: 'sovrium-cloud', on: true }
  const platformOff = { id: 'sovrium-cloud', on: false }

  test('draws the hosting platform sign-in when its variables are set, listed or not', () => {
    expect(isOauthSignInProviderOn('sovrium-cloud', [], {}, platformOn)).toBe(true)
  })

  test('draws nothing of the hosting platform sign-in when its variables are unset', () => {
    expect(isOauthSignInProviderOn('sovrium-cloud', [], {}, platformOff)).toBe(false)
  })

  test('never judges the hosting platform sign-in by social variables', () => {
    const env = { 'SOVRIUM-CLOUD_CLIENT_ID': 'x', 'SOVRIUM-CLOUD_CLIENT_SECRET': 'y' }
    expect(isOauthSignInProviderOn('sovrium-cloud', ['sovrium-cloud'], env, platformOff)).toBe(
      false
    )
  })

  test('judges every other id by the social rule: listed and on', () => {
    expect(isOauthSignInProviderOn('google', ['google'], BOTH, platformOn)).toBe(true)
    expect(isOauthSignInProviderOn('google', ['google'], {}, platformOn)).toBe(false)
    expect(isOauthSignInProviderOn('google', [], BOTH, platformOn)).toBe(false)
  })
})
