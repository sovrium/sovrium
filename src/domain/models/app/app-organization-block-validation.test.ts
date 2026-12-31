/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateOrganizationBlocks } from './app-organization-block-validation'
import type { App } from './app'

const BLOCKS = ['organization-switcher', 'organization-people', 'organization-settings'] as const

const judge = (auth: object, part: object): readonly string[] =>
  validateOrganizationBlocks({ name: 'jobs', auth, ...part } as unknown as App)

const onPage = (type: string) => ({
  pages: [{ name: 'team', components: [{ type: 'stack', children: [{ type }] }] }],
})

describe('validateOrganizationBlocks', () => {
  for (const block of BLOCKS) {
    test(`accepts ${block} with auth.organizations, and refuses it without`, () => {
      expect(judge({ organizations: {} }, onPage(block))).toEqual([])
      const [refusal, ...others] = judge({}, onPage(block))
      expect(others).toEqual([])
      expect(refusal).toContain(`page "team" places ${block}`)
      expect(refusal).toContain('auth.organizations')
    })
  }

  test('asks for auth.apiKeys under the block of keys, once organisations are declared', () => {
    const keys = onPage('organization-api-keys')
    expect(judge({ organizations: {}, apiKeys: true }, keys)).toEqual([])
    expect(judge({ organizations: {} }, keys)[0]).toContain('Set auth.apiKeys: true')
    expect(judge({ organizations: {}, apiKeys: false }, keys)).toHaveLength(1)
    expect(judge({ apiKeys: true }, keys)[0]).toContain('declares no auth.organizations')
  })

  test('reads the shared components too, and a sidebar beside a header', () => {
    const shared = {
      components: [{ name: 'shell', type: 'container', children: [{ type: BLOCKS[0] }] }],
    }
    expect(judge({}, shared)[0]).toContain('a shared component places organization-switcher')
    const twice = {
      pages: [{ name: 'home', components: [{ type: BLOCKS[0] }, { type: BLOCKS[0] }] }],
    }
    expect(judge({ organizations: {} }, twice)).toEqual([])
  })

  test('says nothing of an app that places none', () => {
    expect(judge({}, { pages: [{ name: 'home', components: [{ type: 'text' }] }] })).toEqual([])
  })
})
