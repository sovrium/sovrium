/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tokeniseMakeValue } from '../vendors/make-expression-service'
import {
  droppedReason,
  mapStep,
  stub,
  type LibraryConnection,
  type StepPlacement,
} from './step-service'

const SLACK: LibraryConnection = {
  env: ['SLACK_BOT_TOKEN'],
  operations: { 'post-message': ['channel', 'text'] },
  entry: (name, operations) => ({ name, operations }),
}

const placement: StepPlacement = {
  name: 'notify',
  label: 'Notify',
  tool: 'n8n',
  connection: (slug) => (slug === 'slack' ? SLACK : undefined),
  rendering: { actionOf: new Map(), tool: 'n8n' },
}

describe('mapStep', () => {
  test('an app step the registry maps becomes a library call with the declared parameters only', () => {
    const outcome = mapStep(
      {
        id: 'Notify',
        name: 'Notify',
        kind: 'app-action',
        app: 'n8n-nodes-base.slack',
        operation: 'message.post',
        inputs: { channel: '#sales', text: 'Hi', resource: 'message', extra: 1 },
      },
      placement
    )
    expect(outcome.action).toEqual({
      name: 'notify',
      type: 'connection',
      operator: 'call',
      props: {
        connection: 'slack',
        operation: 'post-message',
        params: { channel: '#sales', text: 'Hi' },
      },
    })
    expect(outcome.connection).toEqual({
      origin: 'library',
      slug: 'slack',
      operation: 'post-message',
    })
  })

  test('an HTTP step becomes an http request with its method upper-cased', () => {
    const outcome = mapStep(
      { id: 'Get', name: 'Get', kind: 'http', method: 'get', url: 'https://x.test', headers: {} },
      placement
    )
    expect(outcome.action).toEqual({
      name: 'notify',
      type: 'http',
      operator: 'request',
      props: { method: 'GET', url: 'https://x.test' },
    })
  })

  test('a credential URL is read from the environment, never written to the config', () => {
    const hook = 'https://hooks.zapier.com/hooks/catch/123/abc/'
    const outcome = mapStep(
      { id: 'P', name: 'Post', kind: 'http', method: 'post', url: hook, headers: {} },
      { ...placement, automation: 'weekly-digest' }
    )
    expect(outcome.action['props']).toEqual({
      method: 'POST',
      url: '$env.WEEKLY_DIGEST_NOTIFY_URL',
    })
    expect(outcome.secretUrl).toEqual({ env: 'WEEKLY_DIGEST_NOTIFY_URL', host: 'hooks.zapier.com' })
    expect(JSON.stringify(outcome)).not.toContain('catch/123')
  })

  test('a URL the adapter marks as a credential uses the variable it names', () => {
    const outcome = mapStep(
      {
        id: 'F',
        name: 'Forward',
        kind: 'http',
        method: 'POST',
        url: 'https://webhook.site/abc',
        urlEnv: 'WEBFLOW_WEBHOOK_CONTACT_URL',
        headers: {},
      },
      placement
    )
    expect(outcome.action['props']).toMatchObject({ url: '$env.WEBFLOW_WEBHOOK_CONTACT_URL' })
    expect(outcome.secretUrl?.host).toBe('webhook.site')
  })

  test('a code step is a stub keeping the code, and a TODO', () => {
    const outcome = mapStep(
      { id: 'C', name: 'C', kind: 'code', lang: 'python', source: 'return []' },
      placement
    )
    expect(outcome.todo?.original).toBe('return []')
    expect(String((outcome.action['props'] as { code: string }).code)).toContain('// return []')
    expect(outcome.todo?.reason).not.toContain('removed')
  })

  test('a code step quotes its code without the credentials its strings held, and counts them', () => {
    const secret = ['hun', 'ter2'].join('')
    const source = `const password = '${secret}'\nconst token = "${secret}"\nreturn []`
    const outcome = mapStep(
      { id: 'C', name: 'C', kind: 'code', lang: 'javascript', source },
      placement
    )
    const code = String((outcome.action['props'] as { code: string }).code)
    expect(code).toContain("// const password = '[credential removed]'")
    expect(code).not.toContain(secret)
    expect(outcome.todo?.original).not.toContain(secret)
    expect(outcome.todo?.reason).toContain('2 credential values were removed')
  })

  test('an unregistered app step is a stub quoting it', () => {
    const outcome = mapStep(
      { id: 'S', name: 'S', kind: 'app-action', app: 'acme', operation: 'x', inputs: {} },
      placement
    )
    expect(outcome.todo?.reason).toContain('acme x')
    expect(stub('n', 'h', 'o', 'r').todo).toEqual({ original: 'o', reason: 'r' })
  })
})

describe('mapStep, native actions and pauses', () => {
  const make: StepPlacement = {
    ...placement,
    tool: 'make',
    rendering: { actionOf: new Map(), tool: 'make' },
  }

  test('a Make Set variable becomes data/set with the variable as a named field', () => {
    const outcome = mapStep(
      {
        id: '5',
        name: 'Set crm id',
        kind: 'app-action',
        app: 'util:SetVariable2',
        operation: '',
        inputs: { name: 'crmId', value: tokeniseMakeValue('{{3.data.id}}', '1') },
      },
      make
    )
    expect(outcome.action).toEqual({
      name: 'notify',
      type: 'data',
      operator: 'set',
      props: { fields: { crmId: '{{step_3.result.data.id}}' } },
    })
  })

  test('a Make Set multiple variables names every variable, a non-identifier one in snake case', () => {
    const outcome = mapStep(
      {
        id: '6',
        name: 'Set ids',
        kind: 'app-action',
        app: 'util:SetVariables',
        operation: '',
        inputs: {
          variables: [
            { name: 'crmId', value: tokeniseMakeValue('{{3.data.id}}', '1') },
            { name: 'deal stage', value: 'won' },
          ],
          scope: 'roundtrip',
        },
      },
      make
    )
    expect(outcome.action['props']).toEqual({
      fields: { crmId: '{{step_3.result.data.id}}', deal_stage: 'won' },
    })
    expect(outcome.loss).toBeUndefined()
  })

  test('a set step that names no variable is a TODO naming data/set', () => {
    const outcome = mapStep(
      {
        id: '7',
        name: 'Set',
        kind: 'app-action',
        app: 'util:SetVariables',
        operation: '',
        inputs: {},
      },
      make
    )
    expect(outcome.todo?.reason).toContain('data/set')
  })

  test('an action row whose inputs do not carry over is a TODO naming the action', () => {
    const outcome = mapStep(
      {
        id: '9',
        name: 'Create',
        kind: 'app-action',
        app: 'airtable:ActionCreateRecord',
        operation: '',
        inputs: {},
      },
      make
    )
    expect(outcome.todo?.reason).toContain('record/create')
  })

  test('a pause becomes delay/wait when its duration has an exact equivalent', () => {
    expect(
      mapStep({ id: 'w', name: 'Wait', kind: 'delay', duration: 'PT2H' }, placement).action
    ).toEqual({ name: 'notify', type: 'delay', operator: 'wait', props: { duration: '2h' } })
    expect(
      mapStep({ id: 'w', name: 'Wait', kind: 'delay', duration: 'P1M' }, placement).todo
    ).toBeDefined()
  })

  test('a step the registry maps to nothing is dropped, with the reason', () => {
    expect(
      droppedReason(
        { id: 'n', name: 'n', kind: 'unknown', sourceType: 'n8n-nodes-base.noOp', raw: {} },
        'n8n'
      )
    ).toContain('no-op')
    expect(
      droppedReason({ id: 'c', name: 'c', kind: 'code', lang: 'javascript', source: '' }, 'n8n')
    ).toBeUndefined()
  })
})
