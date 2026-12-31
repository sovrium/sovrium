/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_EMAIL_LIMITS,
  EMAIL_RUNS_PER_AUTOMATION_PER_DAY,
  EMAIL_RUNS_PER_SENDER_PER_HOUR,
  emailLimitsOf,
  headerSkipReason,
  literalSendersOf,
} from './email-skip-service'
import type { ReceivedEmail } from './email-message-service'

const APP_SENDER = 'notifications@atelier.example'

const message = (
  headers: Readonly<Record<string, string>> = {},
  overrides: Partial<Pick<ReceivedEmail, 'from' | 'to' | 'cc'>> = {}
): Pick<ReceivedEmail, 'headers' | 'from' | 'to' | 'cc'> => ({
  headers: Object.entries(headers).map(([key, value]) => ({ key: key.toLowerCase(), value })),
  from: { address: 'camille@client.example', name: 'Camille' },
  to: [{ address: 'support@atelier.example', name: '' }],
  cc: [],
  ...overrides,
})

const skip = (
  email: Pick<ReceivedEmail, 'headers' | 'from' | 'to' | 'cc'>,
  trigger: { readonly lists?: 'ignore' | 'accept'; readonly to?: readonly string[] } = {}
) => headerSkipReason(email, { trigger, appSenders: [APP_SENDER] })

describe('headerSkipReason', () => {
  test('a person writing starts a run', () => {
    expect(skip(message())).toBeUndefined()
    expect(skip(message({ 'Auto-Submitted': 'no' }))).toBeUndefined()
  })

  test('an automatic reply is skipped by any of its marks', () => {
    expect(skip(message({ 'Auto-Submitted': 'auto-replied' }))).toBe('auto-reply')
    expect(skip(message({ Precedence: 'auto_reply' }))).toBe('auto-reply')
    expect(skip(message({ 'X-Autoreply': 'yes' }))).toBe('auto-reply')
    expect(skip(message({ 'X-Autorespond': 'yes' }))).toBe('auto-reply')
  })

  test('a delivery report is a bounce', () => {
    expect(skip(message({ 'Return-Path': '<>' }))).toBe('bounce')
    expect(
      skip(message({ 'Content-Type': 'multipart/report; report-type=delivery-status; boundary=b' }))
    ).toBe('bounce')
    expect(skip(message({}, { from: { address: 'MAILER-DAEMON@mx.example', name: '' } }))).toBe(
      'bounce'
    )
    expect(skip(message({}, { from: { address: 'postmaster@mx.example', name: '' } }))).toBe(
      'bounce'
    )
  })

  test("the app's own mail is skipped, whatever its case", () => {
    expect(
      skip(message({}, { from: { address: 'Notifications@Atelier.example', name: '' } }))
    ).toBe('own')
  })

  test('list mail is skipped unless the trigger accepts lists', () => {
    expect(skip(message({ 'List-Id': '<weekly.example>' }))).toBe('list')
    expect(skip(message({ Precedence: 'bulk' }))).toBe('list')
    expect(skip(message({ Precedence: 'junk' }))).toBe('list')
    expect(skip(message({ 'List-Id': '<weekly.example>' }), { lists: 'accept' })).toBeUndefined()
  })

  test('the automatic kinds are skipped even when lists are accepted', () => {
    expect(skip(message({ 'Auto-Submitted': 'auto-generated' }), { lists: 'accept' })).toBe(
      'auto-reply'
    )
  })

  test('with to declared, a message must name one of its addresses in To or Cc', () => {
    const to = ['support@atelier.example']
    expect(
      skip(message({}, { to: [{ address: 'sales@atelier.example', name: '' }] }), { to })
    ).toBe('not-addressed')
    expect(
      skip(
        message(
          {},
          {
            to: [{ address: 'sales@atelier.example', name: '' }],
            cc: [{ address: 'SUPPORT@Atelier.example', name: '' }],
          }
        ),
        { to }
      )
    ).toBeUndefined()
  })

  test('the first reason that applies is named', () => {
    expect(skip(message({ 'Auto-Submitted': 'auto-replied', 'List-Id': '<x>' }))).toBe('auto-reply')
  })
})

describe('emailLimitsOf', () => {
  const bounds = { messageBytes: 65_536, attachmentBytes: 16_384 }

  test('takes the sizes from the operator, the ceilings from the engine, and defaults the count', () => {
    expect(emailLimitsOf({}, bounds)).toEqual({
      messageBytes: 65_536,
      attachments: DEFAULT_EMAIL_LIMITS.attachments,
      attachmentBytes: 16_384,
      perSenderPerHour: EMAIL_RUNS_PER_SENDER_PER_HOUR,
      perDay: EMAIL_RUNS_PER_AUTOMATION_PER_DAY,
    })
  })

  test('keeps the attachment count the trigger declares', () => {
    expect(emailLimitsOf({ limits: { attachments: 3 } }, bounds).attachments).toBe(3)
  })

  test('the ceilings are 20 runs a sender an hour and 500 an automation a day', () => {
    expect([EMAIL_RUNS_PER_SENDER_PER_HOUR, EMAIL_RUNS_PER_AUTOMATION_PER_DAY]).toEqual([20, 500])
  })
})

describe('the app’s own addresses and plus-addressing', () => {
  test('a literal from of an email/send step is the app’s own; a template is not', () => {
    expect(
      literalSendersOf([
        { type: 'email', operator: 'send', props: { from: 'Desk <desk@atelier.example>' } },
        { type: 'email', operator: 'send', props: { from: '{{trigger.data.from.address}}' } },
        { type: 'record', operator: 'create', props: { from: 'x@y.example' } },
      ])
    ).toEqual(['desk@atelier.example'])
    expect(
      headerSkipReason(message({}, { from: { address: 'DESK@atelier.example', name: '' } }), {
        trigger: {},
        appSenders: [APP_SENDER, 'desk@atelier.example'],
      })
    ).toBe('own')
  })

  test('a +tag reaches the listed address that has none, never another one', () => {
    const tagged = message({}, { to: [{ address: 'support+refunds@atelier.example', name: '' }] })
    expect(skip(tagged, { to: ['support@atelier.example'] })).toBeUndefined()
    expect(skip(tagged, { to: ['support+sales@atelier.example'] })).toBe('not-addressed')
    expect(skip(tagged, { to: ['sales@atelier.example'] })).toBe('not-addressed')
  })
})
