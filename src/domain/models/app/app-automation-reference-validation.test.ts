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
  validateActionConnectionReferences,
  validateActionTemplateReferences,
  validateAgentActionReferences,
  validateAutomationFailureReferences,
  validateAutomationTableReferences,
  validateFormTriggerReferences,
} from './app-automation-reference-validation'

const asFilters: readonly ((app: App) => unknown)[] = [
  validateAutomationTableReferences,
  validateActionTemplateReferences,
  validateActionConnectionReferences,
  validateAgentActionReferences,
  validateFormTriggerReferences,
  validateAutomationFailureReferences,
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
const orders = {
  id: 1,
  name: 'orders',
  fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
}
const withAutomation = (
  actions: readonly unknown[],
  triggers: readonly unknown[] = [cron],
  extra: Record<string, unknown> = {}
) => ({
  name: 'shop',
  tables: [orders],
  ...extra,
  automations: [{ name: 'digest', triggers, actions }],
})

describe('automation reference siblings', () => {
  test('accept the decoded App and refuse nothing on a clean config', () => {
    const app = Schema.decodeUnknownSync(AppSchema)(withAutomation([note]))
    // The template rule answers its placeholder issues, an empty list when clean.
    expect(asFilters.map((filter) => filter(app))).toEqual([true, [], true, true, true, true])
  })

  test('validateAutomationTableReferences names the missing table, as the schema does', () => {
    const raw = withAutomation(
      [note],
      [cron, { name: 'refund', type: 'record', table: 'refunds', events: ['create'] }]
    )
    const message = validateAutomationTableReferences(raw as never)
    expect(message).toBe(
      "Automation 'digest' record trigger references table 'refunds' which does not exist"
    )
    expect(decodeMessage(raw)).toContain(message as string)
  })

  test('validateActionTemplateReferences lists the templates when none matches', () => {
    const raw = withAutomation([{ name: 'call', type: 'ref', $ref: 'missing' }])
    const message = validateActionTemplateReferences(raw as never)
    expect(message).toBe(
      "Automation 'digest' action 'call' references template 'missing' which does not exist. No action templates are defined in app.actions[]"
    )
  })

  test('validateFormTriggerReferences matches the schema verdict', () => {
    const raw = withAutomation([note], [{ name: 'order-form', type: 'form', form: 'place-order' }])
    const message = validateFormTriggerReferences(raw as never)
    expect(message).toBe(
      "Automation 'digest' form trigger references form 'place-order' which does not exist in app.forms[]"
    )
    expect(decodeMessage(raw)).toContain(message as string)
  })

  test('validateAutomationFailureReferences names the watched automation', () => {
    const raw = withAutomation(
      [note],
      [{ name: 'on-fail', type: 'automation-failure', automations: ['ghost'] }]
    )
    expect(validateAutomationFailureReferences(raw as never)).toBe(
      "Automation 'digest' automation-failure trigger references automation 'ghost' which does not exist"
    )
  })

  test('validateAgentActionReferences needs app.agents for an ai:agent step', () => {
    const step = { name: 'think', type: 'ai', operator: 'agent', props: { agent: 'helper' } }
    expect(validateAgentActionReferences(withAutomation([step]) as never)).toBe(
      "Automation 'digest' uses ai:agent action but app.agents is not configured"
    )
  })

  test('validateActionConnectionReferences names the missing connection', () => {
    const step = { name: 'post', type: 'http', operator: 'post', props: { connection: 'crm' } }
    expect(validateActionConnectionReferences(withAutomation([step]) as never)).toBe(
      "Automation 'digest' action 'post' references connection 'crm' which does not exist"
    )
  })
})
