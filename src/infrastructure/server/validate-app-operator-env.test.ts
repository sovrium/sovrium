/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { appOperatorEnvRefusal, operatorRunnableApp } from './validate-app-operator-env'
import type { App } from '@/domain/models/app'

const newsroom = {
  name: 'newsroom',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [
    {
      id: 1,
      name: 'posts',
      fields: [{ id: 1, name: 'status', type: 'single-line-text' }],
      rowLevelPermissions: {
        read: {
          when: { field: 'status', operator: 'eq', value: 'Published' },
          exemptRoles: ['editor'],
        },
      },
    },
  ],
} as unknown as App

describe('the app a listener runs', () => {
  test('applies the key switch and the exemptions, once however often it is derived', () => {
    const once = operatorRunnableApp(newsroom, { SOVRIUM_API_KEYS: 'off' })
    expect(once.auth?.apiKeys).toBeUndefined()
    const twice = operatorRunnableApp(once, { SOVRIUM_API_KEYS: 'off' })
    expect(JSON.stringify(twice.tables)).toBe(JSON.stringify(once.tables))
    expect(operatorRunnableApp(newsroom, {}).auth?.apiKeys).toBe(true)
  })

  test('refuses what the environment turns off, as a start does', () => {
    expect(appOperatorEnvRefusal(newsroom, { SOVRIUM_API_KEYS: 'maybe' })).toContain(
      'SOVRIUM_API_KEYS'
    )
    expect(appOperatorEnvRefusal(newsroom, {})).toBeUndefined()
  })
})
