/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateOrganizationCode } from './app-organization-code-validation'
import type { App } from './app'

const code = (text: string) => ({
  name: 'compute',
  type: 'code',
  operator: 'runTypescript',
  props: { code: text },
})
const READS_RECORDS = "return await context.actions.record.list({ table: 'invoices' })"

const judge = (part: object, auth: object = { organizations: { sharedTables: ['plans'] } }) =>
  validateOrganizationCode({ name: 'cloud', auth, ...part } as unknown as App)

const automation = (step: object, more: object = {}) => ({
  automations: [{ name: 'price', triggers: [{ type: 'manual' }], actions: [step], ...more }],
})

const agent = (tools: object, more: object = {}) => ({
  agents: [{ name: 'helper', tools, ...more }],
})

const fn = (call?: unknown) => ({ postgres: { functions: [{ name: 'revenue', call }] } })

const trigger = (table: string) => ({ postgres: { triggers: [{ name: 't', table }] } })

describe('code steps', () => {
  test('compute freely on what they are given', () => {
    expect(judge(automation(code('return { total: inputData.lines.length }')))).toEqual([])
  })

  test('reach records only in an automation serving every organisation', () => {
    expect(judge(automation(code(READS_RECORDS)))[0]).toContain(
      'step "compute": its code uses actions'
    )
    expect(judge(automation(code('const { actions } = context')))).toHaveLength(1)
    expect(judge(automation(code(READS_RECORDS), { organizations: 'all' }))).toEqual([])
  })

  test('are followed through a loop and a reusable action', () => {
    const loop = {
      name: 'each',
      type: 'loop',
      props: { items: [], actions: [code(READS_RECORDS)] },
    }
    expect(judge(automation(loop))).toHaveLength(1)
    const shared = {
      ...automation({ name: 'shared', $ref: 'compute-price' }),
      actions: [{ name: 'compute-price', action: code(READS_RECORDS) }],
    }
    expect(judge(shared)[0]).toContain("reached through template 'compute-price'")
  })
})

describe('agents and database code', () => {
  test('an agent neither runs code nor holds customer tables on a schedule', () => {
    const schedule = { cron: '0 6 * * *', taskPrompt: 'Check' }
    expect(judge(agent({ actions: ['code.runTypescript'] }))[0]).toContain('code.runTypescript')
    expect(judge(agent({ actions: [], tables: ['invoices'] }))).toEqual([])
    expect(judge(agent({ actions: [], tables: ['invoices'] }, { schedule }))[0]).toContain(
      'on a schedule'
    )
    expect(judge(agent({ actions: [], tables: ['plans'] }, { schedule }))).toEqual([])
  })

  test('a database function is staff-only and a database trigger leaves customer tables alone', () => {
    expect(judge(fn())).toEqual([])
    expect(judge(fn(['admin']))).toEqual([])
    expect(judge(fn('authenticated'))[0]).toContain('Reserve call to an admin role')
    expect(judge(trigger('invoices'))[0]).toContain('automation with a record trigger')
    expect(judge(trigger('plans'))).toEqual([])
  })
})

describe('an app serving no organisation', () => {
  test('is judged on none of it', () => {
    const part = {
      automations: [{ name: 'a', triggers: [{ type: 'manual' }], actions: [code(READS_RECORDS)] }],
      postgres: { functions: [{ name: 'revenue', call: 'authenticated' }] },
    }
    expect(judge(part, {})).toEqual([])
  })
})
