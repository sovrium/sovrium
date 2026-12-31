/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { shortRelayTokenRefusal, validateEmailTriggers } from './email-trigger-validation'

const RELAY = { type: 'relay', token: '$env.INBOUND_MAIL_TOKEN' }

const appWith = (
  trigger: Readonly<Record<string, unknown>>,
  actions: ReadonlyArray<unknown> = []
) => ({
  buckets: [{ name: 'inbound' }],
  automations: [
    { name: 'support-inbox', triggers: [{ type: 'email', source: RELAY, ...trigger }], actions },
  ],
})

const sendTo = (recipients: Readonly<Record<string, unknown>>) => [
  {
    name: 'acknowledge',
    type: 'email',
    operator: 'send',
    props: { to: 'desk@atelier.example', subject: 'Received', body: 'Thanks.', ...recipients },
  },
]

describe('validateEmailTriggers', () => {
  test('accepts a trigger as declared', () => {
    expect(
      validateEmailTriggers(
        appWith({ to: ['support@atelier.example'], attachments: { bucket: 'inbound' } }, sendTo({}))
      )
    ).toBe(true)
  })

  test('refuses an undeclared bucket, naming it', () => {
    expect(validateEmailTriggers(appWith({ attachments: { bucket: 'scans' } }))).toBe(
      "Automation 'support-inbox': its email trigger stores attachments in bucket 'scans', which the app does not declare."
    )
  })

  test('refuses an agentAllow beyond record.create and record.update', () => {
    expect(validateEmailTriggers(appWith({ agentAllow: ['record.update'] }))).toBe(true)
    expect(validateEmailTriggers(appWith({ agentAllow: ['record.create', 'email.send'] }))).toBe(
      "Automation 'support-inbox': agentAllow may list record.create and record.update only: 'email.send' writes outside the app or cannot be undone, so an agent acting on mail always waits for a person before it."
    )
  })

  test('refuses a to entry that is not an address', () => {
    expect(validateEmailTriggers(appWith({ to: ['support'] }))).toBe(
      "Automation 'support-inbox': its email trigger lists 'support' in to, which is not an email address."
    )
  })

  test('refuses an email/send step reading a recipient from the message, nested or not', () => {
    for (const recipients of [
      { to: '{{trigger.data.from.address}}' },
      { replyTo: '{{trigger.data.replyTo.0.address}}' },
      { bcc: ['{{ trigger.data.cc.0.address }}'] },
    ]) {
      expect(validateEmailTriggers(appWith({}, sendTo(recipients)))).toContain(
        "Automation 'support-inbox': step 'acknowledge' sends to an address read from the received message."
      )
    }
    const nested = [
      {
        name: 'each',
        type: 'flow',
        operator: 'loop',
        props: { actions: sendTo({ cc: '{{trigger.data.to.0.address}}' }) },
      },
    ]
    expect(validateEmailTriggers(appWith({}, nested))).toContain("step 'acknowledge'")
  })

  test('reads the message in the body or the subject without refusal', () => {
    expect(
      validateEmailTriggers(appWith({}, sendTo({ subject: 'Re: {{trigger.data.subject}}' })))
    ).toBe(true)
  })

  test('never reads an automation another trigger starts', () => {
    expect(
      validateEmailTriggers({
        automations: [
          {
            name: 'hook',
            triggers: [{ type: 'webhook' }],
            actions: sendTo({ to: '{{trigger.data.body.email}}' }),
          },
        ],
      })
    ).toBe(true)
  })
})

const template = (to: string, extra: Readonly<Record<string, unknown>> = {}) => ({
  name: 'acknowledge-sender',
  action: {
    type: 'email',
    operator: 'send',
    props: { to, subject: 'Received', body: 'Thanks.' },
  },
  ...extra,
})
const callingTemplate = (
  templates: ReadonlyArray<unknown>,
  step: Readonly<Record<string, unknown>>
) => ({ ...appWith({}, [step]), actions: templates as never })

describe('validateEmailTriggers through action templates', () => {
  const REFUSED = "step 'acknowledge' sends to an address read from the received message."

  test('a template reading the message in its recipients is refused, naming the call site', () => {
    expect(
      validateEmailTriggers(
        callingTemplate([template('{{trigger.data.from.address}}')], {
          name: 'acknowledge',
          $ref: 'acknowledge-sender',
        })
      )
    ).toContain(REFUSED)
  })

  test('a call site handing the message to the template variable is refused', () => {
    expect(
      validateEmailTriggers(
        callingTemplate([template('$recipient')], {
          name: 'acknowledge',
          $ref: 'acknowledge-sender',
          $vars: { recipient: '{{trigger.data.replyTo.0.address}}' },
        })
      )
    ).toContain(REFUSED)
  })

  test("a template variable's default reading the message is refused too", () => {
    expect(
      validateEmailTriggers(
        callingTemplate(
          [template('$recipient', { variables: { recipient: '{{trigger.data.cc.0.address}}' } })],
          { name: 'acknowledge', $ref: 'acknowledge-sender' }
        )
      )
    ).toContain(REFUSED)
  })

  test('a template call nested in a loop is read', () => {
    expect(
      validateEmailTriggers(
        callingTemplate([template('{{trigger.data.from.address}}')], {
          name: 'each',
          type: 'flow',
          operator: 'loop',
          props: { actions: [{ name: 'acknowledge', $ref: 'acknowledge-sender' }] },
        })
      )
    ).toContain(REFUSED)
  })

  test('a template referencing another template is followed', () => {
    const outer = { name: 'ack-wrapper', action: { $ref: 'acknowledge-sender' } }
    expect(
      validateEmailTriggers(
        callingTemplate([outer, template('{{trigger.data.from.address}}')], {
          name: 'acknowledge',
          $ref: 'ack-wrapper',
        })
      )
    ).toContain(REFUSED)
  })

  test('a template sending to a written address, or to one passed as a written value, is accepted', () => {
    expect(
      validateEmailTriggers(
        callingTemplate([template('$recipient')], {
          name: 'acknowledge',
          $ref: 'acknowledge-sender',
          $vars: { recipient: 'desk@atelier.example' },
        })
      )
    ).toBe(true)
    expect(
      validateEmailTriggers(
        callingTemplate([template('desk@atelier.example')], {
          name: 'acknowledge',
          $ref: 'acknowledge-sender',
        })
      )
    ).toBe(true)
  })

  test('two templates referencing each other end, judged as far as they go', () => {
    const a = { name: 'a', action: { $ref: 'b' } }
    const b = { name: 'b', action: { $ref: 'a' } }
    expect(validateEmailTriggers(callingTemplate([a, b], { name: 'x', $ref: 'a' }))).toBe(true)
  })
})

describe('shortRelayTokenRefusal', () => {
  const app = {
    automations: [
      {
        name: 'support-inbox',
        triggers: [{ type: 'email', source: { type: 'relay', token: '$env.INBOUND_MAIL_TOKEN' } }],
        actions: [],
      },
    ],
  } as unknown as Parameters<typeof shortRelayTokenRefusal>[0]

  test('a token shorter than 32 characters is refused, naming the automation and the variable', () => {
    const refusal = shortRelayTokenRefusal(app, { INBOUND_MAIL_TOKEN: 'short-token1' })
    expect(refusal).toBe(
      "Automation 'support-inbox': the relay token in INBOUND_MAIL_TOKEN is shorter than 32 characters. Use a long random value."
    )
    expect(refusal).not.toContain('short-token1')
  })

  test('a token of 32 characters or more starts, and an unset one is left to the relay', () => {
    expect(shortRelayTokenRefusal(app, { INBOUND_MAIL_TOKEN: 'x'.repeat(32) })).toBeUndefined()
    expect(shortRelayTokenRefusal(app, {})).toBeUndefined()
  })
})
