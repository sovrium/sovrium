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
  validateRecordActionColumnReferences,
  validateRecordTriggerConditionFields,
  validateRecordTriggerWatchFields,
} from './app-automation-field-validation'

const asFilters: readonly ((app: App) => unknown)[] = [
  validateRecordTriggerWatchFields,
  validateRecordTriggerConditionFields,
  validateRecordActionColumnReferences,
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

const recordTrigger = (extra: Record<string, unknown>) => ({
  name: 'order-change',
  type: 'record',
  table: 'orders',
  events: ['update'],
  ...extra,
})

const deleteWhere = (field: string) => ({
  name: 'purge',
  type: 'record',
  operator: 'delete',
  props: { table: 'orders', filter: { conditions: [{ field, operator: 'equals', value: 'x' }] } },
})

const condition = (field: string) =>
  recordTrigger({ condition: { conditions: [{ field, operator: 'isNotEmpty' }] } })

describe('automation field siblings', () => {
  test('accept the decoded App and refuse nothing on a clean config', () => {
    const app = Schema.decodeUnknownSync(AppSchema)(withAutomation([deleteWhere('reference')]))
    expect(asFilters.map((filter) => filter(app))).toEqual([true, true, true])
  })

  test('validateRecordTriggerWatchFields matches the schema verdict', () => {
    const raw = withAutomation([note], [cron, recordTrigger({ watchFields: ['status'] })])
    const message = validateRecordTriggerWatchFields(raw as never)
    expect(message).toBe("Automation 'digest' watchField 'status' does not exist in table 'orders'")
    expect(decodeMessage(raw)).toContain(message as string)
  })

  test('validateRecordTriggerConditionFields exempts templates and system columns', () => {
    expect(
      validateRecordTriggerConditionFields(withAutomation([note], [condition('staus')]) as never)
    ).toBe("Automation 'digest' trigger condition field 'staus' does not exist in table 'orders'")
    expect(
      validateRecordTriggerConditionFields(withAutomation([note], [condition('id')]) as never)
    ).toBe(true)
    expect(
      validateRecordTriggerConditionFields(withAutomation([note], [condition('{{x}}')]) as never)
    ).toBe(true)
  })

  test('validateRecordActionColumnReferences names the verb and the declared columns', () => {
    const raw = withAutomation([deleteWhere('referense')])
    const message = validateRecordActionColumnReferences(raw as never)
    expect(message).toBe(
      "Automation 'digest' record action 'purge' filters on field 'referense' which does not exist in table 'orders'. Available: reference"
    )
    expect(decodeMessage(raw)).toContain(message as string)
  })
})
