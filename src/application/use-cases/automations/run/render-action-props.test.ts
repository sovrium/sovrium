/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderDocumentTemplate } from '@/infrastructure/templates/document-template-engine'
import {
  isTemplateHelper,
  renderTemplate,
  renderTemplateFor,
} from '@/infrastructure/templates/template-engine'
import { renderNestedActionProps } from '../action-handlers/run-context-resolution'
import { withHydratedId } from '../hydrated-field-reference'
import { resolveTriggerInValue } from '../resolve-trigger-data'
import { renderActionProps } from './render-action-props'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

/** The production engine: these tests pin the renderer's contract with it. */
const templates: TemplateRenderer = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}

const SHIPPED = new Date('2026-11-26T08:30:00.000Z')

/** Run data a step outside any loop reads. */
const context = {
  steps: {
    host: { usedPercent: 62.4, ok: true, none: null, stops: [1, 2], nested: { a: 1 } },
    order: {
      zip: '007',
      id: 4521,
      shippedAt: SHIPPED,
      customer: withHydratedId({ name: 'Ada' }, '17'),
    },
  },
}

/** A step's props as written. */
const render = (type: string, operator: string, authored: Record<string, unknown>) =>
  renderActionProps({ type, operator, authored, context, templates }).props

/** The body as the receiver reads it, once serialised. */
const sent = (props: Record<string, unknown>): unknown => JSON.parse(JSON.stringify(props['body']))

const typedBody = {
  total: '{{steps.host.usedPercent}}',
  ok: '{{ steps.host.ok }}',
  none: '{{steps.host.none}}',
  stops: '{{steps.host.stops}}',
  nested: '{{steps.host.nested}}',
  zip: '{{steps.order.zip}}',
  shippedAt: '{{steps.order.shippedAt}}',
  customer: '{{steps.order.customer}}',
  missing: '{{steps.order.nothingHere}}',
  label: 'Order {{steps.order.id}}',
  trimmed: '{{trim steps.order.id}}',
  deep: { figures: ['{{steps.host.usedPercent}}', { ok: '{{steps.host.ok}}' }] },
}

const typedExpectation = {
  total: 62.4,
  ok: true,
  none: null,
  stops: [1, 2],
  nested: { a: 1 },
  zip: '007',
  shippedAt: '2026-11-26T08:30:00.000Z',
  customer: '17',
  label: 'Order 4521',
  trimmed: '4521',
  deep: { figures: [62.4, { ok: true }] },
}

describe('renderActionProps: an object request body outside a loop', () => {
  test('a value that is one whole template keeps the type of what it names, at any depth', () => {
    expect(sent(render('http', 'post', { url: 'https://x.test', body: typedBody }))).toEqual(
      typedExpectation
    )
  })

  test('it is the body a step inside a loop sends', () => {
    const nested = renderNestedActionProps(
      { type: 'http', operator: 'post', props: { url: 'https://x.test', body: typedBody } },
      context,
      templates
    ).props
    expect(sent(render('http', 'post', { url: 'https://x.test', body: typedBody }))).toEqual(
      sent(nested)
    )
  })

  test('every http operator with a body and webhook/send do the same', () => {
    const body = { total: '{{steps.host.usedPercent}}' }
    for (const operator of ['request', 'put', 'patch', 'delete']) {
      expect(sent(render('http', operator, { url: 'https://x.test', body }))).toEqual({
        total: 62.4,
      })
    }
    expect(sent(render('webhook', 'send', { url: 'https://x.test', body }))).toEqual({
      total: 62.4,
    })
  })

  test('a form body, headers, the url, query values and a string body stay text', () => {
    const props = render('http', 'post', {
      url: 'https://x.test/orders/{{steps.order.id}}',
      headers: { 'X-Total': '{{steps.host.usedPercent}}' },
      query: { total: '{{steps.host.usedPercent}}' },
      contentType: 'form',
      body: { total: '{{steps.host.usedPercent}}', ok: '{{steps.host.ok}}' },
    })
    expect(props['url']).toBe('https://x.test/orders/4521')
    expect(props['headers']).toEqual({ 'X-Total': '62.4' })
    expect(props['query']).toEqual({ total: '62.4' })
    expect(props['body']).toEqual({ total: '62.4', ok: 'true' })
    const json = render('http', 'post', {
      url: 'https://x.test',
      contentType: 'json',
      body: '{"zip": "{{steps.order.zip}}", "total": "{{steps.host.usedPercent}}"}',
    })
    expect(json['body']).toBe('{"zip": "007", "total": "62.4"}')
  })

  test("another action's props are filled in as text, as before", () => {
    const authored = {
      to: 'ops@example.com',
      subject: 'Disk at {{steps.host.usedPercent}}',
      body: '{{steps.host.usedPercent}}',
      fields: { total: '{{steps.host.usedPercent}}', ok: '{{steps.host.ok}}' },
      prompt: '{{steps.host.stops}}',
    }
    const asText = resolveTriggerInValue(authored, context, templates)
    for (const [type, operator] of [
      ['record', 'create'],
      ['record', 'update'],
      ['ai', 'generate'],
      ['email', 'send'],
    ] as const) {
      const props = render(type, operator, authored)
      expect(props['fields']).toEqual((asText as Record<string, unknown>)['fields'])
      expect(props['subject']).toBe('Disk at 62.4')
      expect(props['prompt']).toBe('1,2')
    }
  })
})

describe('renderActionProps: what the run records of an object request body', () => {
  test('a masked value named by a whole template is recorded masked and sent as itself', () => {
    const authored = {
      url: 'https://x.test',
      body: { token: '{{steps.login.token}}', attempts: '{{steps.login.attempts}}' },
    }
    const real = { steps: { login: { token: 'tok-9f2c', attempts: 2 } } }
    const recorded = { steps: { login: { token: '***', attempts: 2 } } }
    const sentProps = renderActionProps({
      type: 'http',
      operator: 'post',
      authored,
      context: real,
      templates,
    }).props
    const recordedProps = renderActionProps({
      type: 'http',
      operator: 'post',
      authored,
      context: recorded,
      templates,
    }).props
    expect(sentProps['body']).toEqual({ token: 'tok-9f2c', attempts: 2 })
    expect(recordedProps['body']).toEqual({ token: '***', attempts: 2 })
  })
})

describe('renderActionProps: the files of an archive', () => {
  test('a list an earlier step returned stays a list', () => {
    const files = [{ key: 'exports/a.csv' }, 'exports/b.csv']
    const { props } = renderActionProps({
      type: 'file',
      operator: 'compress',
      authored: { files: '{{steps.found.files}}', destination: 'out/{{steps.found.month}}.zip' },
      context: { steps: { found: { files, month: 'march' } } },
      templates,
    })
    expect(props).toEqual({ files, destination: 'out/march.zip' })
  })
})

describe('renderActionProps: the attachments of an email', () => {
  const invite = { key: 'tmp/invite.ics', filename: 'invite.ics', contentType: 'text/calendar' }
  const withInvite = { steps: { invite: { file: invite, uid: 'w@x.test' } } }
  const renderEmail = (attachments: readonly unknown[]) =>
    renderActionProps({
      type: 'email',
      operator: 'send',
      authored: { to: 'a@x.test', subject: 'Invite', body: '<p>Hi</p>', attachments },
      context: withInvite,
      templates,
    }).props

  test('a file a template names stays the object it names, never "[object Object]"', () => {
    const props = renderEmail(['{{steps.invite.file}}'])
    expect(props['attachments']).toEqual([invite])
    expect(JSON.stringify(props)).not.toContain('[object Object]')
  })

  test('a reference written out keeps its shape, its filled values typed', () => {
    expect(renderEmail([{ step: 'invite' }, { key: '{{steps.invite.file.key}}' }])).toEqual(
      expect.objectContaining({
        attachments: [{ step: 'invite' }, { key: 'tmp/invite.ics' }],
      })
    )
  })
})

/** A step's props rendered against the run data `{ text: 'Ada' }`. */
const renderAda = (type: string, operator: string, authored: Record<string, unknown>) =>
  renderActionProps({ type, operator, authored, context: { text: 'Ada' }, templates })

describe('renderActionProps: template text is left to its action', () => {
  test('an inline document template is kept as written while data and output are filled', () => {
    const { props, refusal } = renderAda('document', 'generateImage', {
      template: { inline: '<svg><text>{{name}}</text></svg>' },
      data: { name: '{{text}}' },
      output: { filename: 'badge-{{text}}.png' },
    })
    expect(refusal).toBeUndefined()
    expect(props).toEqual({
      template: { inline: '<svg><text>{{name}}</text></svg>' },
      data: { name: 'Ada' },
      output: { filename: 'badge-Ada.png' },
    })
  })

  test('an email text template is kept, its subject is filled', () => {
    const { props } = renderAda('email', 'send', {
      to: 'a@example.com',
      subject: 'Hi {{text}}',
      template: { inline: '<p>{{name}}</p>' },
      text: { inline: 'Hello {{name}}' },
    })
    expect(props['subject']).toBe('Hi Ada')
    expect(props['template']).toEqual({ inline: '<p>{{name}}</p>' })
    expect(props['text']).toEqual({ inline: 'Hello {{name}}' })
  })
})
