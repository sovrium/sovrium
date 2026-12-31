/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CHECKED_ON, FlowAppCatalogueEntrySchema, operation, scaffold } from './app-catalogue'

const decode = Schema.decodeUnknownSync(FlowAppCatalogueEntrySchema)

const minimal = {
  slug: 'acme',
  title: 'Acme orders (API key)',
  rank: 1,
  provider: { name: 'Acme', docsUrl: 'https://docs.acme.example/api', verifiedOn: CHECKED_ON },
  env: ['ACME_API_KEY'],
  connection: scaffold({
    type: 'apiKey',
    label: 'Acme',
    props: { key: '$env.ACME_API_KEY' },
    baseUrl: 'https://api.acme.example',
  }),
  operations: [operation({ name: 'list-orders', method: 'GET', path: '/orders' })],
  actions: [
    {
      tool: 'zapier',
      app: 'AcmeCLIAPI',
      operation: 'new_order',
      kind: 'step',
      calls: 'list-orders',
    },
  ],
  facts: [
    {
      claim: 'Orders are listed at GET /orders',
      url: 'https://docs.acme.example/api',
      status: 'verified',
    },
  ],
  notes: [],
}

describe('FlowAppCatalogueEntrySchema', () => {
  test('accepts an entry naming its operation and its sources', () => {
    expect(decode(minimal).slug).toBe('acme')
  })

  test('refuses a slug that is not kebab-case', () => {
    expect(() => decode({ ...minimal, slug: 'Acme' })).toThrow()
  })

  test('refuses an env name that is not upper snake case', () => {
    expect(() => decode({ ...minimal, env: ['acmeKey'] })).toThrow()
  })

  test('refuses a fact whose status is not one of the three', () => {
    expect(() =>
      decode({ ...minimal, facts: [{ claim: 'x', url: 'https://a.example', status: 'guessed' }] })
    ).toThrow()
  })

  test('refuses a rank below 1', () => {
    expect(() => decode({ ...minimal, rank: 0 })).toThrow()
  })
})
