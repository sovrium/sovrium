/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  labelOf,
  operationOf,
  pathOfNode,
  stepOfNode,
  triggerOfNode,
  zapierNodeOf,
  type ZapierNode,
} from './zapier-node-service'
import { NO_APP } from './zapier-step-mappings'

const scope = { trigger: '1' }

const node = (app: string, action: string, params?: Record<string, unknown>): ZapierNode => ({
  id: '2',
  app,
  action,
  params,
  title: undefined,
})

describe('zapierNodeOf', () => {
  test('reads an export node, its title from meta when it has none', () => {
    expect(
      zapierNodeOf(
        {
          id: 3,
          selected_api: 'SlackCLIAPI@1.20.0',
          action: 'channel_message',
          params: { text: 'hi' },
          title: null,
          meta: { stepTitle: 'Tell sales' },
        },
        'x'
      )
    ).toEqual({
      id: '3',
      app: 'SlackCLIAPI',
      action: 'channel_message',
      params: { text: 'hi' },
      title: 'Tell sales',
    })
  })

  test('an API-dump step carries no params; a step with no app is not a step', () => {
    expect(zapierNodeOf({ selected_api: 'FilterAPI', action: 'filter' }, '4')?.params).toBe(
      undefined
    )
    expect(zapierNodeOf({ selected_api: null, action: null }, '4')).toEqual({
      id: '4',
      app: NO_APP,
      action: '',
      params: undefined,
      title: 'Step with no app',
    })
  })
})

describe('operationOf and labelOf', () => {
  test('a Formatter is keyed by family and transform', () => {
    expect(
      operationOf(node('ZapierFormatterCLIAPI', 'datetime', { transform: 'formatting' }))
    ).toBe('datetime:formatting')
    expect(operationOf(node('ZapierFormatterCLIAPI', 'text'))).toBe('text')
  })

  test('an opaque action id is left out of the label', () => {
    expect(labelOf(node('CodeCLIAPI', '01929fad-d3dd-62c2-52ed-7868d5fcc691'))).toBe('Code')
    expect(labelOf(node('SlackCLIAPI', 'channel_message'))).toBe('Slack channel_message')
  })
})

describe('stepOfNode', () => {
  test('a code step keeps its code under a line naming the step', () => {
    const step = stepOfNode(node('CodeAPI', 'run_python', { code: 'return 1' }), scope)
    expect(step).toMatchObject({ kind: 'code', lang: 'python' })
    expect(step.kind === 'code' ? step.source : '').toBe(
      '# Zapier Code step, action run_python\nreturn 1'
    )
  })

  test('a webhook with a URL is an HTTP request, its credential headers dropped', () => {
    const step = stepOfNode(
      node('WebHookCLIAPI', 'custom', {
        method: 'patch',
        url: 'https://api.example.com/items/{{1__id}}',
        headers: { Authorization: 'Bearer x', Accept: 'application/json' },
        data: { name: '{{1__name}}' },
      }),
      scope
    )
    expect(step).toMatchObject({
      kind: 'http',
      method: 'PATCH',
      headers: { Accept: 'application/json' },
    })
    expect(JSON.stringify(step)).not.toContain('Bearer')
  })

  test('a delay with a length is a pause; without one it stays an app step', () => {
    expect(
      stepOfNode(node('DelayCLIAPI', 'delay_for', { value: '2', unit: 'hours' }), scope)
    ).toMatchObject({
      kind: 'delay',
      duration: 'PT2H',
    })
    expect(stepOfNode(node('DelayCLIAPI', 'delay_for', {}), scope).kind).toBe('app-action')
  })

  test('a filter with criteria is a gate', () => {
    const step = stepOfNode(
      node('FilterAPI', 'filter', {
        filter_criteria: [{ key: '1__plan', match: 'exact', value: 'pro', group: 1 }],
      }),
      scope
    )
    expect(step.kind).toBe('filter')
  })

  test('a step of an API dump is an app step without inputs', () => {
    expect(stepOfNode(node('SlackCLIAPI', 'channel_message'), scope)).toMatchObject({
      kind: 'app-action',
      inputs: {},
      withoutInputs: true,
    })
  })
})

describe('pathOfNode', () => {
  test('a path with no criteria in the export keeps a rule that does not translate', () => {
    const path = pathOfNode({ ...node('BranchingAPI', 'filter', {}), title: 'Path A' }, 0, scope)
    expect(path.name).toBe('Path A')
    expect(path.condition.rules[0]?.operator).toBe('not in the export')
  })
})

describe('triggerOfNode', () => {
  test('schedules, hooks, records and forms', () => {
    expect(triggerOfNode(node('ScheduleCLIAPI', 'everyDay', { time_of_day: '7am' }))).toEqual({
      kind: 'schedule',
      cron: '0 7 * * *',
    })
    expect(triggerOfNode(node('ScheduleCLIAPI', 'everyDay')).kind).toBe('schedule')
    expect(triggerOfNode(node('WebHookAPI', 'hook'))).toEqual({ kind: 'webhook', method: 'POST' })
    expect(triggerOfNode(node('AirtableCLIAPI', 'newRecord', { tableName: 'Leads' }))).toEqual({
      kind: 'record',
      table: 'Leads',
      events: ['create'],
    })
    expect(
      triggerOfNode(node('TypeformCLIAPI', 'entries_resthook_v2', { form_id: 'abc' }))
    ).toEqual({
      kind: 'form',
      form: 'abc',
      fallback: 'webhook',
      registration: { connection: 'typeform', operation: 'put-webhook' },
    })
  })

  test('a trigger no row maps is quoted', () => {
    expect(triggerOfNode(node('GoogleMailV2CLIAPI', 'new_email'))).toMatchObject({
      kind: 'unknown',
      sourceType: 'GoogleMailV2CLIAPI new_email',
    })
  })
})

describe('a form trigger names the operation that registers its fallback webhook (DEC-758 e)', () => {
  test.each([
    ['TypeformCLIAPI', 'entries_resthook_v2', 'typeform', 'put-webhook'],
    ['JotFormCLIAPI', 'newSubmission', 'jotform', 'create-form-webhook'],
    ['WebflowCLIAPI', 'form_submission', 'webflow', 'create-webhook'],
  ])('%s stays a form trigger, on its credential', (app, action, connection, operation) => {
    expect(
      triggerOfNode({ ...node(app, action, { form_id: 'f1' }), credential: 'zapier:77' })
    ).toEqual({
      kind: 'form',
      form: 'f1',
      fallback: 'webhook',
      registration: { connection, operation, credential: 'zapier:77' },
    })
  })
})

describe('source credentials (DEC-758)', () => {
  test("a step's auth_id is its credential label, never a secret", () => {
    const read = zapierNodeOf(
      { id: 7, selected_api: 'SlackCLIAPI@1.26.4', action: 'channel_message', auth_id: 4_410_982 },
      'x'
    )
    expect(read.credential).toBe('zapier:4410982')
    expect(stepOfNode(read, scope)).toMatchObject({
      kind: 'app-action',
      credential: 'zapier:4410982',
    })
    expect(zapierNodeOf({ id: 8, selected_api: 'FilterAPI', auth_id: null }, 'x').credential).toBe(
      undefined
    )
  })

  test('an app event whose webhook a connection registers stays an app event, on its credential', () => {
    expect(
      triggerOfNode({ ...node('lemlistCLIAPI', 'activity'), credential: 'zapier:6300001' })
    ).toEqual({
      kind: 'app-event',
      app: 'lemlistCLIAPI',
      event: 'activity',
      inputs: {},
      credential: 'zapier:6300001',
    })
  })
})
