/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { loadCatalogue } from './catalogue'
import { OPERATION_PROVIDERS, loadOperationSet } from './operations'

/**
 * An installed operation is called at the connection's `baseUrl` followed by
 * the operation's `path`. The generated paths are relative to the API root the
 * vendor's specification states (the set's own `baseUrl`), so a connection that
 * declares any other root, such as the bare host of an API served under `/v3`,
 * sends every installed operation to an address the provider does not serve.
 */
describe('generated operation sets and their connection entries', () => {
  test('every provider that ships operations has a connection entry of the same slug', async () => {
    const catalogue = await loadCatalogue()
    const connectionSlugs = new Set(
      catalogue.filter((entry) => entry.kind === 'connection').map((entry) => entry.slug)
    )
    expect(OPERATION_PROVIDERS.length).toBeGreaterThan(0)
    expect(OPERATION_PROVIDERS.filter((provider) => !connectionSlugs.has(provider))).toEqual([])
  })

  test.each([...OPERATION_PROVIDERS])(
    'connection/%s declares the API root its generated operations are relative to',
    async (provider) => {
      const set = await loadOperationSet(provider)
      const entry = (await loadCatalogue()).find(
        (candidate) => candidate.kind === 'connection' && candidate.slug === provider
      )
      expect(set?.baseUrl, `${provider}: the operation set states no API root`).toBeDefined()
      expect(entry, `${provider}: no connection entry`).toBeDefined()
      if (entry?.kind !== 'connection' || set === undefined) return
      const built = entry.build({ name: provider, params: {} }) as { readonly baseUrl?: string }
      expect(
        built.baseUrl,
        `connection/${provider} declares baseUrl ${String(built.baseUrl)}, but its generated operations are relative to ${String(set.baseUrl)}`
      ).toBe(set.baseUrl)
    }
  )
})
