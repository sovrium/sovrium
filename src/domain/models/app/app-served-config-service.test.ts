/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { servedAppOf } from './app-served-config-service'
import type { App } from './app'

const decoded = {
  name: 'host',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    { id: 'k', name: 'k', path: '/api-keys', requires: ['auth.apiKeys'] },
    { id: 'a', name: 'a', path: '/about' },
  ],
  automations: [
    {
      name: 'nightly-reset',
      trigger: { type: 'cron', expression: '0 4 * * *' },
      actions: [{ name: 'reset', type: 'app', operator: 'seed', props: { mode: 'reset' } }],
    },
  ],
} as unknown as App

describe('servedAppOf', () => {
  test('drops a page whose requirement the app does not meet', () => {
    const { app } = servedAppOf(decoded, {})
    expect(app.pages?.map((page) => page.path)).toEqual(['/about'])
  })

  test('withholds a self-seed automation the host does not allow, with one notice', () => {
    const { app, selfSeedNotices } = servedAppOf(decoded, {})
    expect(app.automations ?? []).toEqual([])
    expect(selfSeedNotices).toHaveLength(1)
    expect(selfSeedNotices[0]).toContain('nightly-reset')
  })

  test('a host allowing reset keeps the automation and owes no notice', () => {
    const { app, selfSeedNotices } = servedAppOf(decoded, { SOVRIUM_SELF_SEED: 'reset' })
    expect(app.automations?.map((automation) => automation.name)).toEqual(['nightly-reset'])
    expect(selfSeedNotices).toEqual([])
  })

  test('leaves the decoded app untouched', () => {
    servedAppOf(decoded, {})
    expect(decoded.pages).toHaveLength(2)
  })
})
