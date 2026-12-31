/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { messageIdsFor, type ReceivedEmail } from './email-message-service'
import { buildInboundEmailData, senderDomainOf } from './email-trigger-data-service'

const email: ReceivedEmail = {
  headers: [{ key: 'from', value: 'Camille <camille@client.example>' }],
  from: { address: 'camille@client.example', name: 'Camille Roux' },
  to: [{ address: 'support@atelier.example', name: '' }],
  cc: [],
  replyTo: [],
  subject: 'Delivery',
  messageId: '<m2@client.example>',
  inReplyTo: '<m1@client.example>',
  references: '<m1@client.example>',
  date: '2026-11-16T08:12:00.000Z',
  text: 'Thursday, please.',
  html: undefined,
  attachments: [],
}

describe('buildInboundEmailData', () => {
  test('is the parsed message as a run reads it', () => {
    const data = buildInboundEmailData(email, {
      ids: messageIdsFor(email, 'minted'),
      verified: false,
      sanitizedHtml: undefined,
      attachments: [],
      acceptedAt: new Date('2026-11-16T09:00:00.000Z'),
    })
    expect(data).toEqual({
      messageId: 'm2@client.example',
      threadId: 'm1@client.example',
      inReplyTo: 'm1@client.example',
      references: ['m1@client.example'],
      from: { address: 'camille@client.example', name: 'Camille Roux' },
      sender: { verified: false },
      to: [{ address: 'support@atelier.example' }],
      cc: [],
      replyTo: [],
      subject: 'Delivery',
      date: '2026-11-16T08:12:00.000Z',
      text: 'Thursday, please.',
      truncated: false,
      attachments: [],
    })
  })

  test('takes the time it was accepted when the Date does not parse, and keeps the HTML', () => {
    const data = buildInboundEmailData(
      { ...email, date: 'sometime', text: undefined },
      {
        ids: messageIdsFor(email, 'minted'),
        verified: true,
        sanitizedHtml: '<p>From HTML</p>',
        attachments: [],
        acceptedAt: new Date('2026-11-16T09:00:00.000Z'),
      }
    )
    expect(data.date).toBe('2026-11-16T09:00:00.000Z')
    expect(data.html).toBe('<p>From HTML</p>')
    expect(data.text).toBe('From HTML')
    expect(data.sender.verified).toBe(true)
  })
})

describe('senderDomainOf', () => {
  test('is the domain only, lower-cased', () => {
    expect(senderDomainOf('Camille@Client.Example')).toBe('client.example')
  })
})
