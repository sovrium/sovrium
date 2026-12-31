/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EmailSendActionSchema } from './send'

describe('EmailSendActionSchema', () => {
  test('should accept valid email send action', () => {
    const input = {
      name: 'sendWelcome',
      type: 'email',
      operator: 'send',
      props: {
        to: '{{trigger.data.email}}',
        subject: 'Welcome!',
        body: '<h1>Welcome, {{trigger.data.name}}!</h1>',
      },
    }
    const result = Schema.decodeUnknownSync(EmailSendActionSchema)(input)
    expect(result.type).toBe('email')
    expect(result.operator).toBe('send')
    expect(result.props.to).toBe('{{trigger.data.email}}')
  })

  test('should accept with all optional fields', () => {
    const input = {
      name: 'sendNotification',
      type: 'email',
      operator: 'send',
      props: {
        to: 'user@example.com',
        subject: 'Update',
        body: 'Hello',
        from: 'noreply@example.com',
        cc: ['manager@example.com'],
        bcc: ['audit@example.com'],
      },
    }
    const result = Schema.decodeUnknownSync(EmailSendActionSchema)(input)
    expect(result.props.from).toBe('noreply@example.com')
    expect(result.props.cc).toEqual(['manager@example.com'])
    expect(result.props.bcc).toEqual(['audit@example.com'])
  })

  test('should reject missing to', () => {
    const input = {
      name: 'bad',
      type: 'email',
      operator: 'send',
      props: { subject: 'Test', body: 'Hello' },
    }
    expect(() => Schema.decodeUnknownSync(EmailSendActionSchema)(input)).toThrow()
  })

  test('should reject missing subject', () => {
    const input = {
      name: 'bad',
      type: 'email',
      operator: 'send',
      props: { to: 'user@test.example', body: 'Hello' },
    }
    expect(() => Schema.decodeUnknownSync(EmailSendActionSchema)(input)).toThrow()
  })

  describe('templated body and attachments', () => {
    const decode = Schema.decodeUnknownSync(EmailSendActionSchema)
    const base = { name: 'mailInvoice', type: 'email', operator: 'send' } as const
    const envelope = { to: '{{trigger.data.email}}', subject: 'Your invoice' }

    test('accepts a template with data, a text part and attachments instead of body', () => {
      const action = decode({
        ...base,
        props: {
          ...envelope,
          template: { asset: 'templates/invoice-email.html' },
          text: { inline: 'Invoice {{invoice.number}}' },
          data: { invoice: '{{trigger.data}}' },
          attachments: [{ step: 'renderInvoice' }, { key: 'legal/terms.pdf', bucket: 'library' }],
        },
      })
      expect(action.props.body).toBeUndefined()
      expect(action.props.attachments).toHaveLength(2)
    })

    test('accepts attachments beside an inline body', () => {
      const action = decode({
        ...base,
        props: { ...envelope, body: '<p>Attached.</p>', attachments: '{{steps.collect.files}}' },
      })
      expect(action.props.attachments).toBe('{{steps.collect.files}}')
    })

    test('refuses both body and template, and neither', () => {
      expect(() =>
        decode({
          ...base,
          props: { ...envelope, body: '<p>x</p>', template: { inline: '<p>y</p>' } },
        })
      ).toThrow(/exactly one of `body` and `template`/)
      expect(() => decode({ ...base, props: envelope })).toThrow(/exactly one/)
    })

    test('refuses data or text without a template', () => {
      expect(() =>
        decode({ ...base, props: { ...envelope, body: '<p>x</p>', data: { a: 1 } } })
      ).toThrow(/require `template`/)
      expect(() =>
        decode({ ...base, props: { ...envelope, body: '<p>x</p>', text: { inline: 'x' } } })
      ).toThrow(/require `template`/)
    })
  })

  describe('templated subject, CSS inlining and locale', () => {
    const decode = Schema.decodeUnknownSync(EmailSendActionSchema)
    const base = { name: 'mailInvoice', type: 'email', operator: 'send' } as const
    const template = { asset: 'templates/invoice-email.html' }

    test('accepts a subject written as a template source beside a template', () => {
      const action = decode({
        ...base,
        props: {
          to: '{{trigger.data.email}}',
          subject: { inline: 'Invoice {{invoice.number}}' },
          template,
          data: { invoice: '{{trigger.data}}' },
          inlineCss: false,
          locale: 'fr',
        },
      })
      expect(action.props.subject).toEqual({ inline: 'Invoice {{invoice.number}}' })
      expect(action.props.inlineCss).toBe(false)
      expect(action.props.locale).toBe('fr')
    })

    test('keeps a string subject as it is', () => {
      const props = { to: 'a@example.com', subject: 'Invoice {{trigger.data.number}}', template }
      expect(decode({ ...base, props }).props.subject).toBe('Invoice {{trigger.data.number}}')
    })

    test('refuses a templated subject, inlineCss or locale without a template', () => {
      const envelope = { to: 'a@example.com', body: '<p>Hello</p>' }
      expect(() =>
        decode({ ...base, props: { ...envelope, subject: { inline: 'Invoice {{n}}' } } })
      ).toThrow(/require `template`/)
      expect(() =>
        decode({ ...base, props: { ...envelope, subject: 'Hi', inlineCss: true } })
      ).toThrow(/require `template`/)
      expect(() =>
        decode({ ...base, props: { ...envelope, subject: 'Hi', locale: 'fr' } })
      ).toThrow(/require `template`/)
    })
  })
})

describe('EmailSendActionSchema — deliverability props', () => {
  const decode = Schema.decodeUnknownSync(EmailSendActionSchema)
  const base = {
    name: 'newsletter',
    type: 'email',
    operator: 'send',
    props: { to: '{{trigger.data.email}}', subject: 'October news', body: '<p>Hello</p>' },
  }

  test('accepts headers, category, campaign and trackOpens together', () => {
    const result = decode({
      ...base,
      props: {
        ...base.props,
        headers: { 'X-Campaign': 'october', 'List-Id': 'News <news.example.com>' },
        category: 'newsletter',
        campaign: 'october-{{trigger.data.batch}}',
        trackOpens: true,
      },
    })
    expect(result.props.category).toBe('newsletter')
    expect(result.props.trackOpens).toBe(true)
  })

  test('refuses cc or bcc beside category', () => {
    expect(() =>
      decode({ ...base, props: { ...base.props, category: 'newsletter', cc: 'boss@example.com' } })
    ).toThrow('one recipient per message')
  })

  test('refuses a List-Unsubscribe header beside category, since the engine writes it', () => {
    expect(() =>
      decode({
        ...base,
        props: {
          ...base.props,
          category: 'newsletter',
          headers: { 'List-Unsubscribe': '<mailto:x@example.com>' },
        },
      })
    ).toThrow('written by the engine')
  })

  test('accepts a List-Unsubscribe header the author writes on a send without category', () => {
    expect(
      decode({
        ...base,
        props: { ...base.props, headers: { 'List-Unsubscribe': '<mailto:leave@example.com>' } },
      }).props.headers
    ).toEqual({ 'List-Unsubscribe': '<mailto:leave@example.com>' })
  })
})

/** A templated email/send step allowing the given link schemes. */
const kit = (allowedLinkSchemes: unknown) => ({
  name: 'mail',
  type: 'email',
  operator: 'send',
  props: {
    to: 'prospect@example.com',
    subject: 'Your starter kit',
    template: { inline: '<p><a href="sovrium://new">Open in Sovrium</a></p>' },
    allowedLinkSchemes,
  },
})

describe('EmailSendActionSchema — allowedLinkSchemes', () => {
  const decode = Schema.decodeUnknownSync(EmailSendActionSchema)

  test('accepts scheme names beside a template, and beside an inline body', () => {
    expect(decode(kit(['sovrium', 'zoommtg'])).props.allowedLinkSchemes).toEqual([
      'sovrium',
      'zoommtg',
    ])
    expect(
      decode({
        name: 'mail',
        type: 'email',
        operator: 'send',
        props: {
          to: 'a@example.com',
          subject: 'Hi',
          body: '<a href="sovrium://open">Open</a>',
          allowedLinkSchemes: ['sovrium'],
        },
      }).props.allowedLinkSchemes
    ).toEqual(['sovrium'])
  })

  test('is absent when omitted', () => {
    const { allowedLinkSchemes: _unused, ...props } = kit(undefined).props
    expect(decode({ ...kit(undefined), props }).props.allowedLinkSchemes).toBeUndefined()
  })

  test('refuses each scripting scheme, naming it', () => {
    for (const scheme of ['javascript', 'data', 'vbscript']) {
      expect(() => decode(kit(['sovrium', scheme]))).toThrow(scheme)
    }
  })

  test('refuses an empty list, a colon or slashes, and an uppercase or digit-first name', () => {
    for (const bad of [[], ['sovrium:'], ['sovrium://'], ['Sovrium'], ['9p'], ['']]) {
      expect(() => decode(kit(bad))).toThrow()
    }
  })
})
