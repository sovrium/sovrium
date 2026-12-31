/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readOnlyWebhookSourceHints } from './app-read-model-hint-service'
import type { App } from '@/domain/models/app'

const webhook = (name: string, steps: readonly Record<string, unknown>[]) => ({
  name,
  trigger: { type: 'webhook', method: 'GET' },
  actions: steps,
})

const APP = {
  name: 'desk',
  automations: [
    webhook('report', [
      { type: 'record', operator: 'aggregate' },
      { type: 'webhook', operator: 'response' },
    ]),
    webhook('logger', [
      { type: 'record', operator: 'create' },
      { type: 'webhook', operator: 'response' },
    ]),
  ],
  systemSources: [{ name: 'report-source', endpoint: '/api/automations/report/webhook' }],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        { type: 'table', dataSource: { system: { endpoint: '/api/automations/report/webhook' } } },
        { type: 'table', dataSource: { systemSource: 'report-source' } },
        { type: 'table', dataSource: { system: { endpoint: '/api/automations/logger/webhook' } } },
      ],
    },
  ],
} as unknown as App

describe('readOnlyWebhookSourceHints', () => {
  test('hints once per page at a read-only webhook source, never at one that writes', () => {
    const hints = readOnlyWebhookSourceHints(APP)
    expect(hints).toHaveLength(1)
    expect(hints[0]).toContain("'report'")
    expect(hints[0]).toContain("'home'")
    expect(hints[0]).toContain('readModels')
    expect(hints.join()).not.toContain('logger')
  })
})
