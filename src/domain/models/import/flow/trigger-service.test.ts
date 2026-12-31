/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { intervalToCron, mapTrigger } from './trigger-service'
import type { CanonicalFlow } from '../canonical-flow'

const flowWith = (trigger: CanonicalFlow['trigger']): CanonicalFlow => ({
  tool: 'n8n',
  sourceId: '1',
  name: 'Flow',
  active: true,
  trigger,
  steps: [],
  edges: [],
})

describe('mapTrigger', () => {
  test('maps a cron schedule, a webhook and a manual start', () => {
    expect(mapTrigger(flowWith({ kind: 'schedule', cron: '0 8 * * 1' })).trigger).toEqual({
      type: 'cron',
      expression: '0 8 * * 1',
    })
    expect(mapTrigger(flowWith({ kind: 'webhook', method: 'post' })).trigger).toEqual({
      type: 'webhook',
      method: 'POST',
    })
    expect(mapTrigger(flowWith({ kind: 'manual' }))).toEqual({ trigger: { type: 'manual' } })
  })

  test('falls back to a manual start and quotes a trigger that does not map', () => {
    const outcome = mapTrigger(
      flowWith({ kind: 'app-event', app: 'gmail', event: 'new email', inputs: {} })
    )
    expect(outcome.trigger).toEqual({ type: 'manual' })
    expect(outcome.todo).toContain('new email')
  })
})

describe('mapTrigger, interval schedules and imported targets', () => {
  test('writes an interval that divides the hour or the day as cron', () => {
    expect(
      mapTrigger(flowWith({ kind: 'schedule', interval: 'every 15 minutes' })).trigger
    ).toEqual({
      type: 'cron',
      expression: '*/15 * * * *',
    })
    expect(mapTrigger(flowWith({ kind: 'schedule', interval: 'every 6 hours' })).trigger).toEqual({
      type: 'cron',
      expression: '0 */6 * * *',
    })
    expect(mapTrigger(flowWith({ kind: 'schedule', interval: 'daily at 08:05' })).trigger).toEqual({
      type: 'cron',
      expression: '5 8 * * *',
    })
    expect(intervalToCron('every 7 minutes')).toBeUndefined()
    expect(
      mapTrigger(flowWith({ kind: 'schedule', interval: 'every 30 seconds' })).todo
    ).toBeDefined()
  })

  test('maps a record or form trigger only onto a table or form migrated with it', () => {
    const record = flowWith({ kind: 'record', table: 'tblLeads', events: ['create'] })
    expect(
      mapTrigger(record, { table: (source) => (source === 'tblLeads' ? 'leads' : undefined) })
    ).toEqual({
      trigger: { type: 'record', table: 'leads', events: ['create'] },
    })
    expect(mapTrigger(record).todo).toContain('tblLeads')
    const form = flowWith({ kind: 'form', form: 'Signup' })
    expect(mapTrigger(form, { form: () => 'signup' }).trigger).toEqual({
      type: 'form',
      form: 'signup',
    })
  })

  test('a form not migrated starts from the webhook it names as fallback, with a TODO', () => {
    const outcome = mapTrigger(flowWith({ kind: 'form', form: 'tf1', fallback: 'webhook' }))
    expect(outcome.trigger).toEqual({ type: 'webhook', method: 'POST' })
    expect(outcome.todo).toContain('tf1')
    expect(
      mapTrigger(flowWith({ kind: 'form', form: 'tf1', fallback: 'webhook' }), {
        form: () => 'signup',
      }).trigger
    ).toEqual({ type: 'form', form: 'signup' })
  })
})

describe('a form trigger falling back to a webhook (DEC-758 e)', () => {
  test.each([
    ['typeform', 'put-webhook'],
    ['jotform', 'create-form-webhook'],
    ['webflow', 'create-webhook'],
  ])('names the %s operation that registers the webhook', (connection, operation) => {
    const trigger: CanonicalFlow['trigger'] = {
      kind: 'form',
      form: 'f1',
      fallback: 'webhook',
      registration: { connection, operation, credential: 'zapier:77' },
    }
    const outcome = mapTrigger({ ...flowWith(trigger), tool: 'zapier' })
    expect(outcome.trigger).toEqual({ type: 'webhook', method: 'POST' })
    expect(outcome.registration).toEqual({ slug: connection, operation, credential: 'zapier:77' })
    expect(outcome.reason).toContain(`${connection} connection's ${operation} operation`)
  })

  test('an imported form stays a form trigger and needs no registration', () => {
    const outcome = mapTrigger(
      flowWith({
        kind: 'form',
        form: 'f1',
        fallback: 'webhook',
        registration: { connection: 'typeform', operation: 'put-webhook' },
      }),
      { form: () => 'signup' }
    )
    expect(outcome).toEqual({ trigger: { type: 'form', form: 'signup' } })
  })
})

describe('an app event a webhook stands in for (DEC-758)', () => {
  test('becomes a webhook naming the operation that registers it, on its credential', () => {
    const outcome = mapTrigger({
      ...flowWith({
        kind: 'app-event',
        app: 'lemlistCLIAPI',
        event: 'activity',
        inputs: {},
        credential: 'zapier:6300001',
      }),
      tool: 'zapier',
    })
    expect(outcome.trigger).toEqual({ type: 'webhook', method: 'POST' })
    expect(outcome.registration).toEqual({
      slug: 'lemlist',
      operation: 'post-hooks',
      credential: 'zapier:6300001',
    })
    expect(outcome.reason).toContain('post-hooks')
  })
})
