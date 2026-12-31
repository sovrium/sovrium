/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateOrganizationAutomations } from './app-organization-automation-validation'
import type { App } from './app'

const list = (table: string) => ({
  name: 'find',
  type: 'record',
  operator: 'list',
  props: { table },
})
const cron = { type: 'cron', expression: '0 6 * * *' }
const manual = (requiredRole?: string) => ({ type: 'manual', requiredRole })

const judge = (automations: readonly object[], more: object = {}): readonly string[] =>
  validateOrganizationAutomations({
    name: 'cloud',
    auth: { organizations: { sharedTables: ['price_book', 'intake'] } },
    tables: [
      { name: 'invoices', fields: [] },
      { name: 'price_book', fields: [], permissions: { read: 'authenticated' } },
      { name: 'intake', fields: [], permissions: { read: ['admin'] } },
    ],
    automations: automations.map((automation) => ({
      name: 'job',
      actions: [list('invoices')],
      ...automation,
    })),
    ...more,
  } as unknown as App)

const all = (trigger: object, more: object = {}) =>
  judge([{ organizations: 'all', triggers: [trigger], ...more }])
const one = (trigger: object, more: object = {}) => judge([{ triggers: [trigger], ...more }])

const behind = (access?: object) =>
  judge([{ triggers: [{ type: 'form', form: 'ask' }] }], {
    forms: [{ name: 'ask', submitTo: { automation: 'job' }, access }],
  })

describe('an automation serving every organisation', () => {
  test('starts on what no customer does directly', () => {
    for (const trigger of [
      cron,
      { type: 'config-applied' },
      { type: 'automation-failure' },
      { type: 'automation-call' },
      { type: 'auth', events: ['signUp'] },
      { type: 'record', table: 'invoices', events: ['create'] },
      { type: 'comment', table: 'invoices' },
      manual('admin'),
      { type: 'webhook', auth: { type: 'hmac' } },
      { type: 'webhook', auth: { type: 'session', requiredRole: 'admin' } },
    ]) {
      expect(all(trigger)).toEqual([])
    }
  })

  test('is refused on every start a customer makes directly', () => {
    for (const trigger of [
      manual(),
      manual('member'),
      manual('organization:owner'),
      { type: 'form', form: 'ask' },
      { type: 'email' },
      { type: 'folder' },
      { type: 'signature' },
      { type: 'webhook' },
      { type: 'webhook', auth: { type: 'public' } },
      { type: 'webhook', auth: { type: 'projectKey', table: 'invoices' } },
      { type: 'webhook', auth: { type: 'session' } },
      { type: 'webhook', auth: { type: 'session', requiredRole: 'member' } },
    ]) {
      expect(all(trigger)).toHaveLength(1)
      expect(all(trigger)[0]).toContain('a customer may not start it directly')
    }
  })

  test('takes no runAs, and no trigger grant beyond staff', () => {
    expect(all(cron, { runAs: 'bot@acme.example' })[0]).toContain('Remove runAs')
    expect(all(cron, { permissions: { trigger: ['member'] } })[0]).toContain('permissions.trigger')
    expect(all(cron, { permissions: { trigger: ['admin'] } })).toEqual([])
  })
})

describe('every other automation', () => {
  test('reaches a customer table when its start belongs to an organisation', () => {
    for (const trigger of [
      manual('member'),
      { type: 'record', table: 'invoices', events: ['create'] },
      { type: 'webhook', auth: { type: 'session' } },
      { type: 'automation-call' },
    ]) {
      expect(one(trigger)).toEqual([])
    }
  })

  test('is refused a customer table when its start belongs to none', () => {
    for (const trigger of [
      cron,
      { type: 'email' },
      { type: 'auth', events: ['signUp'] },
      { type: 'webhook', auth: { type: 'bearer' } },
      { type: 'record', table: 'intake', events: ['create'] },
    ]) {
      expect(one(trigger)[0]).toContain('Add organizations: all')
      expect(one(trigger, { actions: [list('price_book')] })).toEqual([])
    }
    expect(one(cron, { actions: [list('{{trigger.data.table}}')] })[0]).toContain(
      'named by a template'
    )
  })

  test('is refused behind a form open to everyone, and not behind a signed-in one', () => {
    expect(behind()[0]).toContain('which a visitor may send')
    expect(behind({ require: 'authenticated' })).toEqual([])
  })
})

describe('calls between automations', () => {
  const call = { name: 'go', type: 'automation', operator: 'call', props: { name: 'other' } }
  const pair = (caller: object, called: object) =>
    judge([
      { name: 'job', triggers: [manual('admin')], actions: [call], ...caller },
      { name: 'other', triggers: [{ type: 'automation-call' }], ...called },
    ])
  const every = { organizations: 'all' }

  test('stay on one side', () => {
    expect(pair({}, {})).toEqual([])
    expect(pair(every, every)).toEqual([])
    expect(pair(every, {})[0]).toContain('A run stays on one side')
    expect(pair({}, every)[0]).toContain('A run stays on one side')
  })
})

describe('an app serving no organisation', () => {
  const plain = { auth: {} }

  test('refuses the key, and nothing it could declare before', () => {
    expect(
      judge([{ triggers: [cron] }, { name: 'open', triggers: [{ type: 'webhook' }] }], plain)
    ).toEqual([])
    expect(judge([{ organizations: 'all', triggers: [cron] }], plain)[0]).toContain(
      'Remove organizations'
    )
  })
})
