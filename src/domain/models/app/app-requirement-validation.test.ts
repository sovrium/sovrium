/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema, type App } from './app'
import {
  validateAnalyticsActionRequirement,
  validateApprovalActionRequirement,
  validateAppRoleReferences,
  validateAutomationAuthRequirements,
  validateUserFieldsRequireAuth,
} from './app-requirement-validation'

/** Every sibling must accept the decoded `App`, which is what `AppSchema` hands a filter. */
const asFilters: readonly ((app: App) => unknown)[] = [
  validateUserFieldsRequireAuth,
  validateAppRoleReferences,
  validateAutomationAuthRequirements,
  validateAnalyticsActionRequirement,
  validateApprovalActionRequirement,
]

/** The message `AppSchema` refuses `raw` with — the inline filter's verdict, for parity. */
const decodeMessage = (raw: unknown): string => {
  try {
    Schema.decodeUnknownSync(AppSchema)(raw)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

const note = {
  name: 'note',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return {} }' },
}
const cron = { name: 'nightly', type: 'cron', expression: '0 2 * * *' }
const automation = (actions: readonly unknown[], triggers: readonly unknown[] = [cron]) => ({
  name: 'job',
  triggers,
  actions,
})

describe('app requirement siblings', () => {
  test('accept the decoded App and refuse nothing on a clean config', () => {
    const app = Schema.decodeSync(AppSchema)({ name: 'app' })
    expect(asFilters.map((filter) => filter(app))).toEqual([true, true, true, true, true])
  })

  test('validateUserFieldsRequireAuth matches the schema verdict', () => {
    const raw = {
      name: 'app',
      tables: [{ id: 1, name: 'tasks', fields: [{ id: 1, name: 'owner', type: 'user' }] }],
    }
    const message = validateUserFieldsRequireAuth(raw as never)
    expect(message).toBe('User fields (user, created-by, updated-by) require auth configuration')
    expect(decodeMessage(raw)).toContain(message as string)
  })

  test('validateAutomationAuthRequirements matches the schema verdict', () => {
    const raw = {
      name: 'app',
      automations: [automation([note], [{ name: 'welcome', type: 'auth', events: ['signUp'] }])],
    }
    const message = validateAutomationAuthRequirements(raw as never)
    expect(message).toBe('Auth triggers require auth configuration to be enabled')
    expect(decodeMessage(raw)).toContain(message as string)
  })

  test('validateApprovalActionRequirement refuses an approval step without auth', () => {
    const approval = { name: 'ok', type: 'approval', props: { message: 'Go?' } }
    const raw = { name: 'app', automations: [automation([approval])] }
    expect(validateApprovalActionRequirement(raw as never)).toBe(
      'Approval actions require auth configuration to be enabled'
    )
  })

  test('validateAnalyticsActionRequirement needs an analytics block', () => {
    const raw = { automations: [automation([{ name: 'track', type: 'analytics' }])] }
    expect(validateAnalyticsActionRequirement(raw as never)).toBe(
      'Analytics actions require analytics configuration to be enabled'
    )
    expect(validateAnalyticsActionRequirement({ ...raw, analytics: {} } as never)).toBe(true)
  })
})
