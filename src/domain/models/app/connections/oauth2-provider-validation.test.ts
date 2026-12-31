/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  KNOWN_OAUTH2_PROVIDERS,
  providerIssue,
  withProviderEndpoints,
} from './oauth2-provider-validation'

describe('withProviderEndpoints', () => {
  test('fills both endpoints of a known provider', () => {
    const filled = withProviderEndpoints({ provider: 'google', clientId: 'id' })
    expect(filled.authorizationUrl).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(filled.tokenUrl).toBe('https://oauth2.googleapis.com/token')
    expect(filled.clientId).toBe('id')
  })

  test('lets an explicit endpoint win over the preset', () => {
    const filled = withProviderEndpoints({
      provider: 'google',
      authorizationUrl: 'https://proxy.example.com/auth',
    })
    expect(filled.authorizationUrl).toBe('https://proxy.example.com/auth')
    expect(filled.tokenUrl).toBe('https://oauth2.googleapis.com/token')
  })

  test('leaves props without a known provider unchanged', () => {
    const props = { provider: 'pennylane', tokenUrl: 'https://x.example.com/token' }
    expect(withProviderEndpoints(props)).toBe(props)
    expect(withProviderEndpoints({ provider: 'toString' }).tokenUrl).toBeUndefined()
  })
})

const oauth2 = (props: Record<string, unknown>) => ({ name: 'drive', type: 'oauth2', props })

describe('providerIssue', () => {
  test('refuses an unknown provider that leaves an endpoint missing, naming the known ones', () => {
    const issue = providerIssue(oauth2({ provider: 'pennylane' }))
    expect(issue).toContain("provider 'pennylane'")
    expect(issue).toContain(KNOWN_OAUTH2_PROVIDERS.join(', '))
  })

  test('accepts a known provider, or an unknown one beside explicit endpoints', () => {
    expect(providerIssue(oauth2({ provider: 'google' }))).toBeUndefined()
    expect(
      providerIssue(
        oauth2({
          provider: 'pennylane',
          authorizationUrl: 'https://a.example.com',
          tokenUrl: 'https://t.example.com',
        })
      )
    ).toBeUndefined()
  })

  test('needs only tokenUrl for the client credentials grant', () => {
    expect(
      providerIssue(
        oauth2({
          provider: 'acme',
          grantType: 'clientCredentials',
          tokenUrl: 'https://t.example.com',
        })
      )
    ).toBeUndefined()
  })

  test('ignores connections that are not oauth2, or that name no provider', () => {
    expect(providerIssue({ name: 'k', type: 'apiKey', props: { provider: 'x' } })).toBeUndefined()
    expect(providerIssue(oauth2({}))).toBeUndefined()
  })
})
