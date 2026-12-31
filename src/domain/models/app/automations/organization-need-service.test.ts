/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { organizationNeedOf } from './organization-need-service'
import type { App } from '@/domain/models/app'

type Automation = NonNullable<App['automations']>[number]

const reading = (table: string) => ({
  name: 'find',
  type: 'record',
  operator: 'list',
  props: { table },
})

/** Why the first of `automations` needs an organisation, in an app sharing its price book. */
const needOf = (automations: readonly object[], more: object = {}): string | undefined => {
  const declared = automations.map((automation, index) => ({
    name: `job-${index}`,
    triggers: [{ type: 'cron', expression: '0 6 * * *' }],
    actions: [],
    ...automation,
  }))
  const app = {
    name: 'desk',
    auth: { organizations: { sharedTables: ['price_book'] } },
    tables: [{ name: 'invoices' }, { name: 'price_book' }],
    automations: declared,
    ...more,
  } as unknown as App
  return organizationNeedOf(app, declared[0] as unknown as Automation)
}

describe('organizationNeedOf', () => {
  test('names the customer table a run reaches, itself or through a call', () => {
    expect(needOf([{ actions: [reading('invoices')] }])).toContain('"invoices"')
    expect(needOf([{ actions: [reading('{{trigger.data.table}}')] }])).toContain('by a template')
    const calling = { name: 'go', type: 'automation', operator: 'call', props: { name: 'job-1' } }
    expect(needOf([{ actions: [calling] }, { actions: [reading('invoices')] }])).toContain(
      '"invoices"'
    )
  })

  test('names the role inside an organisation its start asks for', () => {
    const role = 'organization:owner'
    for (const start of [
      { triggers: [{ type: 'manual', requiredRole: role }] },
      { triggers: [{ type: 'webhook', auth: { type: 'session', requiredRole: role } }] },
      { permissions: { trigger: ['admin', role] } },
    ]) {
      expect(needOf([start])).toContain(role)
    }
  })

  test('is nothing for shared tables, a job serving them all, and an app serving none', () => {
    expect(needOf([{ actions: [reading('price_book')] }])).toBeUndefined()
    expect(needOf([{ triggers: [{ type: 'manual' }] }])).toBeUndefined()
    expect(needOf([{ organizations: 'all', actions: [reading('invoices')] }])).toBeUndefined()
    expect(needOf([{ actions: [reading('invoices')] }], { auth: {} })).toBeUndefined()
  })
})
