/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  changedAutomations,
  changedReusableActions,
  findOutsideSends,
} from './outside-sending-service'
import { agentPlace, stepPlace } from './sent-place-words-service'

const ACCOUNTANT = 'compta@cabinet-morel.example'

const tables = [
  {
    name: 'invoices',
    label: 'Invoice',
    labelPlural: 'Invoices',
    fields: [
      { name: 'reference', type: 'single-line-text' },
      { name: 'email', type: 'email' },
      { name: 'phone', type: 'phone-number' },
    ],
  },
]

/** An email step to `to`, whose subject says `subject`. */
const email = (to: string, subject: string) => ({
  name: 'send_email',
  type: 'email',
  operator: 'send',
  props: { to, subject, body: 'Hello' },
})

const onNewInvoice = (step: unknown) => ({
  name: 'tell-the-accountant',
  triggers: [{ type: 'record', table: 'invoices', events: ['create'] }],
  actions: [step],
})

const weeklySent = {
  name: 'send-the-sent-invoices',
  trigger: { type: 'cron', expression: 'every Monday at 8:00' },
  actions: [
    {
      name: 'records',
      type: 'record',
      operator: 'list',
      props: {
        table: 'invoices',
        filter: { conditions: [{ field: 'status', operator: 'equals', value: 'Sent' }] },
      },
    },
    {
      name: 'each_record',
      type: 'loop',
      operator: 'each',
      props: {
        items: '{{records.records}}',
        actions: [email(ACCOUNTANT, 'Invoice {{loop.item.reference}} sent')],
      },
    },
  ],
}

const app = (automations: readonly unknown[]) => ({ tables, automations })

/** A step calling the automation `name`. */
const call = (name: string) => ({
  name: 'call',
  type: 'automation',
  operator: 'call',
  props: { name },
})

/** An email to the accountant on each new invoice, attaching `attachments`. */
const attach = (attachments: unknown) => {
  const step = email(ACCOUNTANT, 'A new invoice')
  return onNewInvoice({ ...step, props: { ...step.props, attachments } })
}

describe('findOutsideSends', () => {
  test('finds an email quoting the watched record, sent to a written address', () => {
    const step = email(ACCOUNTANT, 'New invoice {{trigger.data.record.reference}}')
    expect(findOutsideSends({ before: app([]), candidate: app([onNewInvoice(step)]) })).toEqual([
      {
        automation: 'tell-the-accountant',
        way: 'email',
        step: 'email',
        places: [{ name: ACCOUNTANT, mayBeAccount: true }],
        table: 'invoices',
        label: 'Invoices',
        details: ['reference'],
        where: [],
      },
    ])
  })

  test('names each detail the email quotes, by its label, in the order quoted', () => {
    const labelled = [
      {
        name: 'invoices',
        labelPlural: 'Invoices',
        fields: [
          { name: 'reference', label: 'Reference' },
          { name: 'amount', label: 'Amount' },
        ],
      },
    ]
    const step = email(ACCOUNTANT, 'Invoice {{trigger.data.record.reference}}')
    const both = {
      ...step,
      props: { ...step.props, body: 'Amount: {{trigger.data.record.amount}}' },
    }
    const [send] = findOutsideSends({
      before: undefined,
      candidate: { tables: labelled, automations: [onNewInvoice(both)] },
    })
    expect(send?.details).toEqual(['Reference', 'Amount'])
  })

  test('finds the records a scheduled list sends, with its equals conditions', () => {
    const [send] = findOutsideSends({ before: undefined, candidate: app([weeklySent]) })
    expect(send?.where).toEqual([{ column: 'status', value: 'Sent' }])
    expect(send?.places).toEqual([{ name: ACCOUNTANT, mayBeAccount: true }])
  })

  test('cannot count a list read with another condition', () => {
    const lessThan = structuredClone(weeklySent)
    lessThan.actions[0]!.props = {
      table: 'invoices',
      filter: { conditions: [{ field: 'amount', operator: 'lessThan', value: '100' }] },
    }
    expect(findOutsideSends({ before: undefined, candidate: app([lessThan]) })[0]?.where).toBe(
      undefined
    )
  })

  test('finds copies, hidden copies, display names and lists, each named by its address', () => {
    const step = email(
      'Hélène <helene@atelier.example>',
      'Invoice {{trigger.data.record.reference}}'
    )
    const copied = {
      ...step,
      props: { ...step.props, cc: [ACCOUNTANT], bcc: 'a@x.test, b@x.test' },
    }
    const [send] = findOutsideSends({ before: undefined, candidate: app([onNewInvoice(copied)]) })
    expect(send?.places.map((place) => place.name)).toEqual([
      'helene@atelier.example',
      ACCOUNTANT,
      'a@x.test',
      'b@x.test',
    ])
  })

  test('holds a value mixing a display name and another address, naming each address', () => {
    const step = email(
      `Hélène <helene@atelier.example>, ${ACCOUNTANT}`,
      '{{trigger.data.record.reference}}'
    )
    const [send] = findOutsideSends({ before: undefined, candidate: app([onNewInvoice(step)]) })
    expect(send?.places).toEqual([
      { name: 'helene@atelier.example', mayBeAccount: false },
      { name: ACCOUNTANT, mayBeAccount: false },
    ])
  })

  test('holds a code step always, named by its type and the host its code reaches', () => {
    const code = {
      name: 'pass_on',
      type: 'code',
      operator: 'runTypescript',
      props: { code: "fetch('https://hooks.example/in', { body: context.inputData })" },
    }
    const [send] = findOutsideSends({ before: undefined, candidate: app([onNewInvoice(code)]) })
    expect(send?.way).toBe('step')
    expect(send?.step).toBe('code')
    expect(send?.places).toEqual([{ name: 'hooks.example', mayBeAccount: false }])
  })

  test('holds any step not known to stay inside once it reads the run, and names the step', () => {
    const ssh = {
      name: 'run',
      type: 'ssh',
      operator: 'command',
      props: { command: 'echo {{trigger.data.record.reference}}' },
    }
    const fixed = { ...ssh, props: { command: 'uptime' } }
    const [send] = findOutsideSends({ before: undefined, candidate: app([onNewInvoice(ssh)]) })
    expect(send?.places).toEqual([stepPlace('ssh')])
    expect(findOutsideSends({ before: undefined, candidate: app([onNewInvoice(fixed)]) })).toEqual(
      []
    )
  })

  test('holds a call into an automation that sends outside, followed through its own calls', () => {
    const mailer = { ...weeklySent, name: 'mailer', trigger: { type: 'automation-call' } }
    const relay = { name: 'relay', trigger: { type: 'automation-call' }, actions: [call('mailer')] }
    const before = app([mailer, relay])
    const [send] = findOutsideSends({
      before,
      candidate: app([mailer, relay, onNewInvoice(call('relay'))]),
    })
    expect(send?.automation).toBe('tell-the-accountant')
    expect(send?.places).toEqual([{ name: ACCOUNTANT, mayBeAccount: true }])
    expect(send?.table).toBe('invoices')
    const looping = { name: 'loop', trigger: { type: 'automation-call' }, actions: [call('loop')] }
    expect(findOutsideSends({ before: undefined, candidate: app([looping]) })).toEqual([])
  })

  test('finds a send inside one path of a branch', () => {
    const branch = {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: {
        paths: [{ name: 'one', actions: [email(ACCOUNTANT, '{{trigger.data.record.reference}}')] }],
      },
    }
    const [send] = findOutsideSends({ before: undefined, candidate: app([onNewInvoice(branch)]) })
    expect(send?.places[0]?.name).toBe(ACCOUNTANT)
  })

  test('finds a web request by its host and a text message by its number, never an account', () => {
    const web = {
      name: 'post',
      type: 'http',
      operator: 'post',
      props: {
        url: 'https://hooks.example/in',
        body: { ref: '{{trigger.data.record.reference}}' },
      },
    }
    const sms = {
      name: 'text',
      type: 'notification',
      operator: 'sms',
      props: { to: '+33639985678', body: 'Invoice {{trigger.data.record.reference}}' },
    }
    const found = findOutsideSends({
      before: undefined,
      candidate: app([onNewInvoice(web), { ...onNewInvoice(sms), name: 'text-it' }]),
    })
    expect(found.map((send) => [send.way, send.places])).toEqual([
      ['web', [{ name: 'hooks.example', mayBeAccount: false }]],
      ['text', [{ name: '+33639985678', mayBeAccount: false }]],
    ])
  })

  test('never reads an address as an account where anyone can sign up', () => {
    const step = email(ACCOUNTANT, '{{trigger.data.record.reference}}')
    const [send] = findOutsideSends({
      before: undefined,
      candidate: { ...app([onNewInvoice(step)]), auth: { allowSignUp: true, strategies: [] } },
    })
    expect(send?.places).toEqual([{ name: ACCOUNTANT, mayBeAccount: false }])
  })

  test('counts nothing it cannot read: a run from no record list', () => {
    const step = email(ACCOUNTANT, '{{trigger.data.amount}}')
    const hook = { name: 'hook', trigger: { type: 'webhook' }, actions: [step] }
    const [send] = findOutsideSends({ before: undefined, candidate: app([hook]) })
    expect(send?.table).toBeUndefined()
    expect(send?.where).toBeUndefined()
  })

  test('leaves out an in-app notification', () => {
    const inApp = {
      name: 'notify',
      type: 'notification',
      operator: 'create',
      props: { title: '{{trigger.data.record.reference}}' },
    }
    expect(findOutsideSends({ before: undefined, candidate: app([onNewInvoice(inApp)]) })).toEqual(
      []
    )
  })

  test("leaves out the record's own address and a message quoting no detail", () => {
    const own = email('{{trigger.data.record.email}}', 'Welcome {{trigger.data.record.company}}')
    const plain = email(ACCOUNTANT, 'Weekly reminder')
    expect(findOutsideSends({ before: undefined, candidate: app([onNewInvoice(own)]) })).toEqual([])
    expect(findOutsideSends({ before: undefined, candidate: app([onNewInvoice(plain)]) })).toEqual(
      []
    )
  })

  test('leaves out the account of the person a record names, unless anyone can sign up', () => {
    const followed = tables.map((table) => ({
      ...table,
      fields: [...table.fields, { name: 'followed_by', label: 'Followed by', type: 'user' }],
    }))
    const told = onNewInvoice(
      email('{{trigger.data.record.followed_by.email}}', '{{trigger.data.record.reference}}')
    )
    const found = (auth: object) =>
      findOutsideSends({
        before: undefined,
        candidate: { auth, tables: followed, automations: [told] },
      })
    const strategies = [{ type: 'emailAndPassword' }]
    expect(found({ strategies, allowSignUp: false })).toEqual([])
    expect(found({ strategies, allowSignUp: true })).toMatchObject([
      { places: [{ name: 'the person in Followed by', mayBeAccount: false }] },
    ])
  })

  test('leaves out an automation that was already there unchanged', () => {
    const step = email(ACCOUNTANT, 'New invoice {{trigger.data.record.reference}}')
    const same = app([onNewInvoice(step)])
    expect(findOutsideSends({ before: same, candidate: structuredClone(same) })).toEqual([])
  })

  test('follows a reusable action an automation uses, its variables filled', () => {
    const template = {
      name: 'tell',
      variables: { reference: '' },
      action: email(ACCOUNTANT, 'Invoice $reference'),
    }
    const uses = onNewInvoice({
      name: 'tell',
      type: 'ref',
      $ref: 'tell',
      $vars: { reference: '{{trigger.data.record.reference}}' },
    })
    const [send] = findOutsideSends({
      before: undefined,
      candidate: { ...app([uses]), actions: [template] },
    })
    expect(send?.automation).toBe('tell-the-accountant')
    expect(send?.places).toEqual([{ name: ACCOUNTANT, mayBeAccount: true }])
    expect(send?.details).toEqual(['reference'])
  })

  test('reads a call to an automation the app does not name, or names by a template, as unknown', () => {
    const named = findOutsideSends({
      before: undefined,
      candidate: app([onNewInvoice(call('no-such-automation'))]),
    })
    const templated = findOutsideSends({
      before: undefined,
      candidate: app([onNewInvoice(call('{{trigger.data.record.reference}}'))]),
    })
    for (const [send] of [named, templated]) {
      expect(send?.step).toBe('call')
      expect(send?.places[0]?.name).toMatch(/cannot be named/)
    }
  })

  test('reads an email attaching a stored file as reading the app, never a bundled asset', () => {
    for (const stored of [
      ['invoices/statement.pdf'],
      [{ key: 'a.pdf', bucket: 'library' }],
      [{ step: 'render' }],
      [{ record: { table: 'invoices', id: '1', field: 'pdf' } }],
    ]) {
      const [send] = findOutsideSends({ before: undefined, candidate: app([attach(stored)]) })
      expect(send?.places[0]?.name).toBe(ACCOUNTANT)
    }
    expect(
      findOutsideSends({ before: undefined, candidate: app([attach([{ asset: 'terms.pdf' }])]) })
    ).toEqual([])
  })

  test('names an AI agent step as an agent, whatever its words', () => {
    const agent = {
      name: 'review',
      type: 'ai',
      operator: 'agent',
      props: { agent: 'helper', task: 'Review the invoice' },
    }
    const [send] = findOutsideSends({ before: undefined, candidate: app([onNewInvoice(agent)]) })
    expect(send?.step).toBe('AI agent')
    expect(send?.places).toEqual([agentPlace('helper')])
  })

  test('reads a notification to people each run names as outside only where anyone can sign up', () => {
    const notify = {
      name: 'notify',
      type: 'notification',
      operator: 'create',
      props: { kind: 'invoice', recipients: '{{trigger.data.record.owner}}', title: 'New' },
    }
    const open = { ...app([onNewInvoice(notify)]), auth: { allowSignUp: true, strategies: [] } }
    expect(findOutsideSends({ before: undefined, candidate: open })[0]?.step).toBe('notification')
    expect(findOutsideSends({ before: undefined, candidate: app([onNewInvoice(notify)]) })).toEqual(
      []
    )
  })
})

describe('changedAutomations', () => {
  const step = email(ACCOUNTANT, 'New invoice {{trigger.data.record.reference}}')

  test('reads the same automation, its keys in another order, as unchanged', () => {
    const automation = onNewInvoice(step)
    const reordered = {
      actions: automation.actions,
      triggers: automation.triggers,
      name: automation.name,
    }
    expect(changedAutomations({ before: app([automation]), candidate: app([reordered]) })).toEqual(
      []
    )
  })

  test('reads an automation using a reusable action that changed as changed, a removal as nothing', () => {
    const uses = onNewInvoice({ name: 'tell', type: 'ref', $ref: 'tell' })
    const before = { ...app([uses]), actions: [{ name: 'tell', action: email('a@x.test', 'Hi') }] }
    const after = { ...app([uses]), actions: [{ name: 'tell', action: email(ACCOUNTANT, 'Hi') }] }
    expect(changedAutomations({ before, candidate: after }).map(([name]) => name)).toEqual([
      'tell-the-accountant',
    ])
    expect(changedReusableActions({ before, candidate: after })).toEqual([
      { name: 'tell', added: false },
    ])
    expect(changedAutomations({ before, candidate: app([]) })).toEqual([])
  })
})
