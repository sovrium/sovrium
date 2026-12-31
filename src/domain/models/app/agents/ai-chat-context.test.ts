/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildAiChatContext } from './ai-chat-context'

describe('buildAiChatContext', () => {
  test('includes table names, field names, and field types', () => {
    const context = buildAiChatContext({
      appName: 'crm',
      userRole: 'member',
      tables: [
        {
          name: 'tickets',
          fields: [
            { name: 'title', type: 'single-line-text' },
            { name: 'priority', type: 'single-select', options: ['low', 'high'] },
          ],
        },
      ],
    })
    expect(context).toContain('tickets')
    expect(context).toContain('title')
    expect(context).toContain('single-line-text')
  })

  test('includes per-field access level — unrestricted fields are read-write', () => {
    const context = buildAiChatContext({
      appName: 'hr',
      userRole: 'member',
      tables: [{ name: 'employees', fields: [{ name: 'name', type: 'single-line-text' }] }],
    })
    expect(context).toMatch(/access: read-write/)
  })

  test('renders a write-restricted field as read-only', () => {
    const context = buildAiChatContext({
      appName: 'hr',
      userRole: 'member',
      tables: [
        {
          name: 'employees',
          fields: [{ name: 'salary', type: 'number' }],
          permissions: { fields: [{ field: 'salary', read: 'all', write: ['admin'] }] },
        },
      ],
    })
    expect(context).toMatch(/salary \(type: number, access: read\)/)
  })

  test('omits tables the role cannot read', () => {
    const context = buildAiChatContext({
      appName: 'app',
      userRole: 'member',
      tables: [
        { name: 'public-info', fields: [{ name: 'title', type: 'single-line-text' }] },
        {
          name: 'secrets',
          fields: [{ name: 'value', type: 'single-line-text' }],
          permissions: { read: ['admin'] },
        },
      ],
    })
    expect(context).toContain('public-info')
    expect(context).not.toContain('secrets')
  })

  test('includes only manual-trigger automations and marks them triggerable', () => {
    const context = buildAiChatContext({
      appName: 'app',
      userRole: 'member',
      automations: [
        {
          name: 'weekly-report',
          description: 'Generate weekly sales report',
          trigger: { type: 'manual' },
        },
        { name: 'daily-sync', description: 'Sync CRM data', trigger: { type: 'cron' } },
      ],
    })
    expect(context).toContain('weekly-report')
    expect(context).toContain('Generate weekly sales report')
    expect(context).toMatch(/canTrigger: true/)
    expect(context).not.toContain('daily-sync')
  })

  test('scopes tables to pageContext.allowedTables when provided', () => {
    const context = buildAiChatContext({
      appName: 'app',
      userRole: 'member',
      tables: [
        { name: 'tickets', fields: [{ name: 'title', type: 'single-line-text' }] },
        { name: 'invoices', fields: [{ name: 'amount', type: 'number' }] },
      ],
      pageContext: { page: 'support', allowedTables: ['tickets'] },
    })
    expect(context).toContain('tickets')
    expect(context).toContain('support')
    expect(context).not.toContain('invoices')
  })

  test('includes single-select and multi-select option values', () => {
    const context = buildAiChatContext({
      appName: 'app',
      userRole: 'member',
      tables: [
        {
          name: 'tickets',
          fields: [
            { name: 'priority', type: 'single-select', options: ['low', 'high', 'critical'] },
            { name: 'tags', type: 'multi-select', options: ['bug', 'feature'] },
          ],
        },
      ],
    })
    expect(context).toContain('low')
    expect(context).toContain('critical')
    expect(context).toContain('bug')
    expect(context).toContain('feature')
  })

  test('never echoes credentials or env var names', () => {
    const context = buildAiChatContext({ appName: 'app', userRole: 'member' })
    expect(context).not.toContain('AUTH_SECRET')
    expect(context).not.toContain('DATABASE_URL')
  })

  test('is a pure function — identical input yields identical output', () => {
    const input = {
      appName: 'app',
      userRole: 'member',
      tables: [{ name: 'tasks', fields: [{ name: 'title', type: 'single-line-text' }] }],
    }
    expect(buildAiChatContext(input)).toBe(buildAiChatContext(input))
  })
})
