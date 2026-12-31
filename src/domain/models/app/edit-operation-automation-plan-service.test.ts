/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { planAddAutomation } from './edit-operation-automation-plan-service'
import type { EditPlan, PlanInput } from './edit-operation-plan-service'

const TEXT = `name: atelier
tables:
  - id: 1
    name: invoices
    fields:
      - { id: 1, name: number, label: Number, type: single-line-text }
      - { id: 2, name: client_email, label: Client email, type: email }
      - { id: 3, name: due_on, label: Due on, type: date }
      - { id: 4, name: status, label: Status, type: single-select, options: [Sent, Paid] }
      - { id: 5, name: amount, label: Amount, type: currency, currency: EUR }
`

const inputOf = (text: string): PlanInput => ({
  text,
  parts: readAppParts(Bun.YAML.parse(text)),
  roles: ['admin', 'member', 'viewer'],
  signIn: true,
})

const INPUT = inputOf(TEXT)

const written = (plan: EditPlan): { readonly automations?: readonly unknown[] } => {
  expect(plan.kind).toBe('write')
  return plan.kind === 'write' ? (Bun.YAML.parse(plan.content) as object) : {}
}

const answered = (plan: EditPlan) => {
  expect(plan.kind).toBe('answer')
  return plan.kind === 'answer' ? plan.result : undefined
}

/** The app's owner, read as her address. */
const OWNER = { kind: 'address', address: 'helene@atelier-lune.example' } as const

const REMINDER = {
  name: 'Remind late payers',
  entity: 'Invoices',
  when: 'schedule',
  schedule: 'every weekday at 9:00',
  if: [
    { detail: 'status', is: 'equal-to', value: 'sent' },
    { detail: 'Due on', is: 'before', value: 'today' },
  ],
  do: 'email',
  to: 'Client email',
  subject: 'Invoice {Number} is overdue',
  message: 'It was due on {Due on}.',
} as const

/** The invoices, each with who follows it. */
const FOLLOWED = inputOf(
  `${TEXT}      - { id: 6, name: followed_by, label: Followed by, type: user }\n`
)

describe('planAddAutomation, who an email goes to', () => {
  test('"me" is the address of the owner, once it is read, and the answer names it', () => {
    const plan = planAddAutomation(INPUT, { ...REMINDER, to: 'me' })
    if (plan.kind !== 'owner') throw new Error('the owner was not asked for')
    const told = plan.then(OWNER)
    expect(JSON.stringify(written(told).automations)).toContain(
      '"to":"helene@atelier-lune.example"'
    )
    expect(told).toMatchObject({
      summary: expect.stringContaining(
        'it emails the owner of the app, helene@atelier-lune.example'
      ),
    })
    expect(answered(plan.then({ kind: 'none' }))).toMatchObject({
      status: 'refused',
      reason: 'missing-prerequisite',
    })
  })

  test('a person detail is written to only on the records that have one', () => {
    const list = JSON.stringify(
      written(planAddAutomation(FOLLOWED, { ...REMINDER, to: 'Followed by' })).automations
    )
    expect(list).toContain('"to":"{{loop.item.followed_by.email}}"')
    expect(list).toContain('{"field":"followed_by","operator":"isNotEmpty"}')
    const { schedule: _schedule, if: _if, ...rest } = REMINDER
    const plan = planAddAutomation(FOLLOWED, { ...rest, when: 'changed', to: 'Followed by' })
    const changed = JSON.stringify(written(plan).automations)
    expect(changed).toContain('"condition":{"conditions":[{"field":"followed_by"')
    // What it is about is unchanged: a change of any detail still starts it.
    expect(changed).not.toContain('watchFields')
  })
})

describe('planAddAutomation', () => {
  test('a schedule lists the records `if` selects and acts once per record', () => {
    const plan = planAddAutomation(INPUT, REMINDER)
    expect(written(plan).automations).toEqual([
      {
        name: 'remind-late-payers',
        trigger: { type: 'cron', expression: 'every weekday at 9:00' },
        actions: [
          {
            name: 'records',
            type: 'record',
            operator: 'list',
            props: {
              table: 'invoices',
              filter: {
                conditions: [
                  { field: 'status', operator: 'equals', value: 'Sent' },
                  { field: 'due_on', operator: 'lessThan', value: '$today' },
                  { field: 'client_email', operator: 'isNotEmpty' },
                ],
              },
            },
          },
          {
            name: 'each_record',
            type: 'loop',
            operator: 'each',
            props: {
              items: '{{records.records}}',
              actions: [
                {
                  name: 'send_email',
                  type: 'email',
                  operator: 'send',
                  props: {
                    to: '{{loop.item.client_email}}',
                    subject: 'Invoice {{loop.item.number}} is overdue',
                    body: 'It was due on {{loop.item.due_on}}.',
                  },
                },
              ],
            },
          },
        ],
      },
    ])
    expect(plan.kind === 'write' ? plan.changed : []).toEqual([
      { kind: 'automation', name: 'Remind late payers' },
    ])
    expect(plan.kind === 'write' ? plan.summary : '').toContain('Every weekday at 9:00')
  })

  test('changed with `if` watches the details it names; set writes today on the same record', () => {
    const plan = planAddAutomation(INPUT, {
      name: 'Stamp',
      entity: 'invoice',
      when: 'changed',
      if: [{ detail: 'Status', is: 'equal-to', value: 'Paid' }],
      do: 'set',
      set: { detail: 'Due on', value: 'today' },
    })
    expect(written(plan).automations?.[0]).toMatchObject({
      trigger: {
        type: 'record',
        table: 'invoices',
        events: ['update'],
        watchFields: ['status'],
        condition: {
          conditions: [{ field: 'status', operator: 'equals', value: 'Paid' }],
        },
      },
      actions: [
        {
          type: 'record',
          operator: 'update',
          props: { id: '{{trigger.data.record.id}}', data: { due_on: '{{today}}' } },
        },
      ],
    })
  })

  test('changed with set and no `if` never watches the detail it sets', () => {
    const plan = planAddAutomation(INPUT, {
      name: 'Touch',
      entity: 'Invoices',
      when: 'changed',
      do: 'set',
      set: { detail: 'Due on', value: 'today' },
    })
    const trigger = (written(plan).automations?.[0] as { trigger: { watchFields: string[] } })
      .trigger
    expect(trigger.watchFields).toEqual(['number', 'client_email', 'status', 'amount'])
  })

  test('a schedule without `if` is refused with a call that has one', () => {
    const { if: _, ...withoutIf } = REMINDER
    const result = answered(planAddAutomation(INPUT, withoutIf))
    expect(result).toMatchObject({ status: 'refused', reason: 'invalid-arguments' })
    expect(result?.summary).toContain('{"if":[{"detail":"Status","is":"equal-to","value":"Sent"}]}')
  })

  test('a schedule the grammar does not take is refused with its own sentence', () => {
    const result = answered(planAddAutomation(INPUT, { ...REMINDER, schedule: 'every other day' }))
    expect(result).toMatchObject({ status: 'refused', reason: 'invalid-arguments' })
    expect(result?.summary).toContain('"every other day"')
  })

  test('a schedule written as a cron expression is taken, and said in words', () => {
    const plan = planAddAutomation(INPUT, { ...REMINDER, schedule: ' 0 9 * * 1-5 ' })
    expect(plan).toMatchObject({ kind: 'write' })
    if (plan.kind !== 'write') return
    expect(plan.content).toContain('0 9 * * 1-5')
    expect(plan.summary).toContain('Weekdays 09:00, for each invoice whose')
  })

  test('days with no time are refused with the same days and a time', () => {
    const result = answered(planAddAutomation(INPUT, { ...REMINDER, schedule: 'every Monday' }))
    expect(result?.summary).toBe(
      '"every Monday" says no time. Write the time too, as in "every monday at 9:00". Nothing was changed.'
    )
  })

  test('a quoted detail, a recipient or a tested detail the app lacks is an unknown name', () => {
    const quoted = answered(planAddAutomation(INPUT, { ...REMINDER, subject: 'Invoice {Numbr}' }))
    expect(quoted).toMatchObject({ reason: 'unknown-name', suggestions: ['Number'] })
    const recipient = answered(planAddAutomation(INPUT, { ...REMINDER, to: 'Customer' }))
    expect(recipient).toMatchObject({ reason: 'unknown-name' })
    const notEmail = answered(planAddAutomation(INPUT, { ...REMINDER, to: 'Number' }))
    expect(notEmail).toMatchObject({ reason: 'invalid-arguments', suggestions: ['Client email'] })
  })

  test('an address is sent to as written', () => {
    const { schedule: _, if: __, ...onRecord } = REMINDER
    const plan = planAddAutomation(INPUT, {
      ...onRecord,
      when: 'added',
      to: 'compta@atelier.example',
    })
    expect(JSON.stringify(written(plan))).toContain('"to":"compta@atelier.example"')
  })

  test('anything but one bare address is refused, offering an address or the email detail', () => {
    const { schedule: _, if: __, ...onRecord } = REMINDER
    const sent = [
      '{{trigger.data.record.number}}@relances.example',
      '{Number}@relances.example',
      'a@atelier.example, b@atelier.example',
      'Compta <compta@atelier.example>',
      'compta@atelier',
      '{Client email}',
    ]
    sent.forEach((to) => {
      const result = answered(planAddAutomation(INPUT, { ...onRecord, when: 'added', to }))
      expect(result).toMatchObject({ status: 'refused', reason: 'invalid-arguments' })
      expect(result?.summary).toMatch(/one address/)
      expect(result?.summary).toContain('Client email')
      expect(result?.summary).not.toContain('relances')
    })
  })

  test('the same automation twice is done with nothing changed; another under its name is refused', () => {
    const first = planAddAutomation(INPUT, REMINDER)
    const again = inputOf(first.kind === 'write' ? first.content : '')
    expect(answered(planAddAutomation(again, REMINDER))).toMatchObject({
      status: 'done',
      changed: [],
    })
    expect(
      answered(planAddAutomation(again, { ...REMINDER, subject: 'Late: {Number}' }))
    ).toMatchObject({ status: 'refused', reason: 'already-exists' })
  })

  test('one whose condition names the detail by a reference is the same automation', () => {
    const call = {
      ...{ name: 'Stamp', entity: 'invoice', when: 'changed' as const, do: 'set' as const },
      if: [{ detail: 'Status', is: 'equal-to' as const, value: 'Paid' }],
      set: { detail: 'Due on', value: 'today' },
    }
    const first = planAddAutomation(INPUT, call)
    const content = first.kind === 'write' ? first.content : ''
    const byReference = content.replace(
      /field: status\b/,
      "field: '{{trigger.data.record.status}}'"
    )
    expect(byReference).not.toBe(content)
    expect(answered(planAddAutomation(inputOf(byReference), call))).toMatchObject({
      status: 'done',
      changed: [],
    })
  })
})

describe('add_automation: a wait, and by hand', () => {
  test('a wait comes before the action, said in the summary', () => {
    const plan = planAddAutomation(INPUT, {
      name: 'Thank later',
      entity: 'Invoices',
      when: 'changed',
      if: [{ detail: 'Status', is: 'equal-to', value: 'Paid' }],
      wait: '2 days',
      do: 'email',
      to: 'Client email',
      subject: 'Thanks for {Number}',
      message: 'Thank you.',
    })
    const automation = written(plan).automations?.[0] as { actions: { type: string }[] }
    expect(automation.actions.map((step) => step.type)).toEqual(['delay', 'email'])
    expect(plan.kind === 'write' ? plan.summary : '').toContain('2 days')
  })

  test('by hand runs from a manual trigger over the records if selects, and needs if', () => {
    const plan = planAddAutomation(INPUT, {
      name: 'Mark paid',
      entity: 'Invoices',
      when: 'by-hand',
      if: [{ detail: 'Status', is: 'equal-to', value: 'Sent' }],
      do: 'set',
      set: { detail: 'Status', value: 'Paid' },
    })
    const automation = written(plan).automations?.[0] as { trigger: { type: string } }
    expect(automation.trigger.type).toBe('manual')
    const without = planAddAutomation(INPUT, {
      name: 'Mark all paid',
      entity: 'Invoices',
      when: 'by-hand',
      do: 'set',
      set: { detail: 'Status', value: 'Paid' },
    })
    expect(answered(without)).toMatchObject({ reason: 'invalid-arguments' })
  })

  test('a wait that is not a number and a unit is refused', () => {
    const plan = planAddAutomation(INPUT, { ...REMINDER, wait: 'soon' })
    expect(answered(plan)).toMatchObject({ reason: 'invalid-arguments' })
  })
})
