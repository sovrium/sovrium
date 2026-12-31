/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  outsideTableStepRefusal,
  refusingOutsideTables,
  stepTableRefusal,
  tableNotTextRefusal,
} from './outside-table-refusal'
import type { ActionHandler, ActionOutcome, AutomationContext } from '../shared'
import type { App } from '@/domain/models/app'

const app = {
  name: 'atelier-lefort',
  tables: [
    { id: 1, name: 'visits', fields: [] },
    {
      id: 2,
      name: 'customers',
      source: { connection: 'ops-db', table: 'crm.customers', primaryKey: 'customer_id' },
      fields: [],
    },
  ],
} as unknown as App

const step = (type: string, operator: string, props: unknown) => ({ type, operator, props })

describe('stepTableRefusal', () => {
  test('lets a step naming an own table, or none, through', () => {
    expect(stepTableRefusal(app, step('record', 'list', { table: 'visits' }))).toBeUndefined()
    expect(stepTableRefusal(app, step('record', 'list', {}))).toBeUndefined()
    expect(stepTableRefusal(app, step('record', 'list', undefined))).toBeUndefined()
    expect(stepTableRefusal(app, step('record', 'list', { table: null }))).toBeUndefined()
  })

  test('refuses a step naming an outside table, naming the table', () => {
    expect(stepTableRefusal(app, step('ai', 'translate', { table: 'customers' }))).toBe(
      outsideTableStepRefusal('customers')
    )
  })

  test.each([
    ['a list', ['customers']],
    ['a number', 40],
    ['an object', { name: 'customers' }],
    ['a boolean', true],
  ])('refuses a table named as %s, whichever table it would read as', (_, table) => {
    expect(stepTableRefusal(app, step('record', 'create', { table }))).toBe(tableNotTextRefusal)
    expect(stepTableRefusal(app, step('auth', 'grantAccess', { table }))).toBe(tableNotTextRefusal)
  })

  test("reads an approval's record and its tables", () => {
    const onRecord = { record: { table: 'customers', id: '1' } }
    const onTables = { tables: { names: ['visits', 'customers'], lock: true } }
    expect(stepTableRefusal(app, step('approval', 'request', onRecord))).toBe(
      outsideTableStepRefusal('customers')
    )
    expect(stepTableRefusal(app, step('approval', 'request', onTables))).toBe(
      outsideTableStepRefusal('customers')
    )
    expect(
      stepTableRefusal(app, step('approval', 'request', { tables: { names: ['visits', 7] } }))
    ).toBe(tableNotTextRefusal)
    expect(
      stepTableRefusal(app, step('approval', 'request', { record: { table: 'visits' } }))
    ).toBeUndefined()
  })

  test("reads a notification's source and a seed run's tables", () => {
    const notify = { title: 'Hi', source: { table: 'customers', recordId: '1' } }
    expect(stepTableRefusal(app, step('notification', 'create', notify))).toBe(
      outsideTableStepRefusal('customers')
    )
    expect(stepTableRefusal(app, step('app', 'seed', { tables: ['visits', 'customers'] }))).toBe(
      outsideTableStepRefusal('customers')
    )
    expect(stepTableRefusal(app, step('app', 'seed', { tables: ['visits'] }))).toBeUndefined()
  })
})

describe('refusingOutsideTables', () => {
  const answered: ActionOutcome = { status: 'success', output: { ran: true } }
  const handler: ActionHandler = () => Effect.succeed(answered)
  const run = (props: unknown) =>
    Effect.runPromise(
      // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- probe test: the stand-in handler needs no service, so no requirement is left to provide
      refusingOutsideTables(handler)(
        step('record', 'read', props),
        app,
        {} as AutomationContext
      ) as Effect.Effect<ActionOutcome>
    )

  test('fails the step before the handler runs, and not as a retryable failure', async () => {
    expect(await run({ table: 'customers', id: '1' })).toEqual({
      status: 'failure',
      error: outsideTableStepRefusal('customers'),
      retryable: false,
    })
  })

  test('runs the handler for an own table', async () => {
    expect(await run({ table: 'visits', id: '1' })).toEqual(answered)
  })
})
