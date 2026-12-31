/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  accountEnvName,
  accountSuffixOf,
  connectionEnvRenames,
  connectionForAccount,
  renameEnvReferences,
  sharedEnvOf,
} from './connection-env-service'

describe('accountSuffixOf', () => {
  test('the app’s own name adds no suffix', () => {
    expect(accountSuffixOf('stripe', 'stripe')).toBeUndefined()
  })
  test('a numbered name adds its number', () => {
    expect(accountSuffixOf('stripe', 'stripe-2')).toBe('2')
    expect(accountSuffixOf('microsoft-365', 'microsoft-365-2')).toBe('2')
  })
  test('another name adds itself', () => {
    expect(accountSuffixOf('stripe', 'billing-eu')).toBe('BILLING_EU')
  })
})

describe('accountEnvName', () => {
  test('the suffix goes after the app’s stem', () => {
    expect(accountEnvName('apify', '2', 'APIFY_TOKEN')).toBe('APIFY_2_TOKEN')
    expect(accountEnvName('jira', 'OPS', 'JIRA_BASE_URL')).toBe('JIRA_OPS_BASE_URL')
  })
  test('a name without the stem gains the suffix at its end', () => {
    expect(accountEnvName('apify', '2', 'TOKEN')).toBe('TOKEN_2')
  })
})

describe('sharedEnvOf', () => {
  test('an OAuth2 client’s id and secret are shared', () => {
    const connection = {
      type: 'oauth2',
      props: { clientId: '$env.GOOGLE_CLIENT_ID', clientSecret: '$env.GOOGLE_CLIENT_SECRET' },
    }
    expect([...sharedEnvOf(connection)]).toEqual(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'])
  })
  test('nothing else is shared', () => {
    expect(sharedEnvOf({ type: 'bearer', props: { token: '$env.X_TOKEN' } }).size).toBe(0)
    expect(sharedEnvOf(undefined).size).toBe(0)
  })
})

describe('connectionEnvRenames', () => {
  test('an OAuth2 connection keeps its client, and renames its instance URL', () => {
    const renames = connectionEnvRenames({
      slug: 'lucca',
      name: 'lucca-2',
      env: ['LUCCA_CLIENT_ID', 'LUCCA_CLIENT_SECRET', 'LUCCA_BASE_URL'],
      connection: {
        type: 'oauth2',
        props: { clientId: '$env.LUCCA_CLIENT_ID', clientSecret: '$env.LUCCA_CLIENT_SECRET' },
        baseUrl: '$env.LUCCA_BASE_URL',
      },
    })
    expect([...renames]).toEqual([['LUCCA_BASE_URL', 'LUCCA_2_BASE_URL']])
  })
  test('under the app’s own name nothing is renamed', () => {
    expect(
      connectionEnvRenames({ slug: 'a', name: 'a', env: ['A_TOKEN'], connection: {} }).size
    ).toBe(0)
  })
})

describe('renameEnvReferences', () => {
  test('rewrites every reference, embedded ones included, and leaves the rest', () => {
    const renames = new Map([
      ['ZENDESK_SUBDOMAIN', 'ZENDESK_2_SUBDOMAIN'],
      ['ZENDESK_EMAIL', 'ZENDESK_2_EMAIL'],
    ])
    expect(
      renameEnvReferences(
        {
          baseUrl: 'https://$env.ZENDESK_SUBDOMAIN.zendesk.com/api/v2',
          props: { username: '$env.ZENDESK_EMAIL/token', password: '$env.OTHER' },
          list: ['$env.ZENDESK_EMAIL', 3],
        },
        renames
      )
    ).toEqual({
      baseUrl: 'https://$env.ZENDESK_2_SUBDOMAIN.zendesk.com/api/v2',
      props: { username: '$env.ZENDESK_2_EMAIL/token', password: '$env.OTHER' },
      list: ['$env.ZENDESK_2_EMAIL', 3],
    })
  })
})

describe('connectionForAccount', () => {
  test('renames the value and the variables together', () => {
    expect(
      connectionForAccount({
        slug: 'apify',
        name: 'apify-2',
        env: ['APIFY_BASE_URL', 'APIFY_TOKEN'],
        connection: {
          type: 'bearer',
          props: { token: '$env.APIFY_TOKEN' },
          baseUrl: '$env.APIFY_BASE_URL',
        },
      })
    ).toEqual({
      connection: {
        type: 'bearer',
        props: { token: '$env.APIFY_2_TOKEN' },
        baseUrl: '$env.APIFY_2_BASE_URL',
      },
      env: ['APIFY_2_BASE_URL', 'APIFY_2_TOKEN'],
    })
  })
})
