/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EmailTriggerSchema } from './email'
import { TriggerSchema } from './trigger'

const relay = { type: 'relay', token: '$env.INBOUND_MAIL_TOKEN' } as const

describe('EmailTriggerSchema', () => {
  const decode = Schema.decodeUnknownSync(EmailTriggerSchema)

  test('accepts the bare relay trigger', () => {
    const result = decode({ type: 'email', source: relay })
    expect(result.source.type).toBe('relay')
    expect(result.limits).toBeUndefined()
  })

  test('accepts every option at its documented bound', () => {
    const result = decode({
      type: 'email',
      name: 'support-inbox',
      history: 'minimal',
      source: relay,
      to: ['support@atelier-marceau.example'],
      lists: 'accept',
      limits: { attachments: 20 },
      attachments: { bucket: 'inbound' },
      authservId: 'mx.atelier-marceau.example',
      retentionDays: 365,
      agentAllow: ['record.create', 'record.update'],
    })
    expect(result.limits?.attachments).toBe(20)
    expect(result.agentAllow).toEqual(['record.create', 'record.update'])
  })

  test('takes no attachment at all when the limit is zero', () => {
    expect(decode({ type: 'email', source: relay, limits: { attachments: 0 } }).limits).toEqual({
      attachments: 0,
    })
  })

  test('refuses a token written as a literal, naming why', () => {
    expect(() =>
      decode({ type: 'email', source: { type: 'relay', token: 'relay-secret-2026' } })
    ).toThrow(/must be an \$env\. reference/)
  })

  test('refuses a relay without a token', () => {
    expect(() => decode({ type: 'email', source: { type: 'relay' } })).toThrow()
  })

  test('refuses more than 20 attachments', () => {
    expect(() => decode({ type: 'email', source: relay, limits: { attachments: 21 } })).toThrow()
  })

  test.each(['messageBytes', 'attachmentBytes', 'perSenderPerHour', 'perDay'])(
    'refuses the removed limit %s',
    (key) => {
      const input: unknown = { type: 'email', source: relay, limits: { [key]: 1024 } }
      expect(() =>
        Schema.decodeUnknownSync(EmailTriggerSchema)(input, { onExcessProperty: 'error' })
      ).toThrow(key)
    }
  )

  test('refuses a retention outside 1 to 365 days', () => {
    expect(() => decode({ type: 'email', source: relay, retentionDays: 0 })).toThrow()
    expect(() => decode({ type: 'email', source: relay, retentionDays: 366 })).toThrow()
  })

  test('refuses an empty to list and an empty agentAllow list', () => {
    expect(() => decode({ type: 'email', source: relay, to: [] })).toThrow()
    expect(() => decode({ type: 'email', source: relay, agentAllow: [] })).toThrow()
  })

  test('refuses a lists value other than ignore and accept', () => {
    expect(() => decode({ type: 'email', source: relay, lists: 'reply' })).toThrow()
  })

  test('is a member of the trigger union', () => {
    expect(Schema.decodeSync(TriggerSchema)({ type: 'email', source: relay }).type).toBe('email')
  })
})
