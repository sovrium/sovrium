/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findFixedSends, staysInsideTheApp } from './fixed-sending-service'
import type { App } from '@/domain/models/app'

const PRESS = 'press@gazette.example'

const tables = [
  {
    name: 'invoices',
    labelPlural: 'Invoices',
    fields: [
      { name: 'reference', type: 'single-line-text' },
      { name: 'email', type: 'email' },
    ],
  },
]

const step = (type: string, operator: string, props: unknown) => ({
  name: 'step',
  type,
  operator,
  props,
})

const email = (to: string, extra: object = {}) =>
  step('email', 'send', { to, subject: 'Our new studio', body: 'Come and see', ...extra })

const post = step('http', 'post', { url: 'https://hooks.example/in', body: { ping: 'yes' } })

const markDraft = step('record', 'update', {
  table: 'invoices',
  id: '1',
  data: { status: 'Draft' },
})

const onNewInvoice = (action: unknown, name = 'on-new-invoice') => ({
  name,
  triggers: [{ type: 'record', table: 'invoices', events: ['create'] }],
  actions: [action],
})

const app = (automations: readonly unknown[], more: object = {}): App =>
  ({ name: 'atelier', tables, automations, ...more }) as unknown as App

const sendsOf = (candidate: App, before?: App) =>
  findFixedSends({ before, candidate }).map(({ way, places }) => [
    way,
    ...places.map((place) => place.name),
  ])

describe('findFixedSends', () => {
  test('names a fixed email, one attaching an asset, a text and a web request', () => {
    const sms = step('notification', 'sms', { to: '+33639985678', body: 'We are open' })
    const hook = step('webhook', 'send', { url: 'https://hooks.example/out', body: { on: 'yes' } })
    const asset = email(PRESS, { attachments: [{ asset: 'images/logo.png' }] })
    for (const [action, expected] of [
      [email(PRESS), ['email', PRESS]],
      [asset, ['email', PRESS]],
      [sms, ['text', '+33639985678']],
      [post, ['web', 'hooks.example']],
      [hook, ['web', 'hooks.example']],
    ] as const) {
      expect(sendsOf(app([onNewInvoice(action)]))).toEqual([[...expected]])
    }
  })

  test('follows a reusable action and a called automation', () => {
    const templates = { actions: [{ name: 'tell', action: email(PRESS) }] }
    const uses = onNewInvoice({ name: 'tell', type: 'ref', $ref: 'tell' })
    expect(sendsOf(app([uses], templates))).toEqual([['email', PRESS]])
    const mailer = onNewInvoice(email(PRESS), 'mailer')
    const calls = onNewInvoice(step('automation', 'call', { name: 'mailer' }))
    expect(sendsOf(app([mailer, calls]), app([mailer]))).toEqual([['email', PRESS]])
  })

  test('leaves out what carries a record, the record’s own address, and what was there', () => {
    const filled = email(PRESS, { subject: 'Invoice {{trigger.data.record.reference}}' })
    expect(sendsOf(app([onNewInvoice(filled)]))).toEqual([])
    expect(sendsOf(app([onNewInvoice(email('{{trigger.data.record.email}}'))]))).toEqual([])
    const same = app([onNewInvoice(email(PRESS))])
    expect(sendsOf(structuredClone(same), same)).toEqual([])
  })

  test('names no step it cannot read as a send', () => {
    const uptime = step('ssh', 'command', { command: 'uptime' })
    expect(sendsOf(app([onNewInvoice(uptime)]))).toEqual([])
  })
})

describe('staysInsideTheApp', () => {
  test('is true of steps on records, through a reusable action and a call too', () => {
    const templates = { actions: [{ name: 'mark', action: markDraft }] }
    const uses = onNewInvoice({ name: 'mark', type: 'ref', $ref: 'mark' })
    const calls = onNewInvoice(step('automation', 'call', { name: 'on-new-invoice' }), 'caller')
    expect(staysInsideTheApp(app([uses, calls], templates))).toBe(true)
  })

  test('is false of any step that may leave, or that cannot be read', () => {
    for (const action of [
      email(PRESS),
      email('{{trigger.data.record.email}}'),
      post,
      step('ssh', 'command', { command: 'uptime' }),
      step('notification', 'create', { title: 'New' }),
      step('automation', 'call', { name: 'no-such-automation' }),
      step('loop', 'each', { items: '{{x}}', actions: [post] }),
    ]) {
      expect(staysInsideTheApp(app([onNewInvoice(action)])), JSON.stringify(action)).toBe(false)
    }
  })

  test('is false when another automation, an unused reusable action or a table may send', () => {
    const marks = onNewInvoice(markDraft)
    expect(staysInsideTheApp(app([marks, onNewInvoice(post, 'other')]))).toBe(false)
    expect(staysInsideTheApp(app([marks], { actions: [{ name: 'tell', action: post }] }))).toBe(
      false
    )
    const webhooks = [{ url: 'https://hooks.example/in', events: ['create'] }]
    expect(staysInsideTheApp(app([marks], { tables: [{ ...tables[0], webhooks }] }))).toBe(false)
  })
})
