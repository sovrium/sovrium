/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  adminInboundEmailEraseRequestSchema,
  adminInboundEmailExportRequestSchema,
  adminInboundEmailEraseResponseSchema,
  adminInboundEmailExportResponseSchema,
  inboundEmailDataSchema,
  inboundEmailRelayResponseSchema,
} from './inbound-email'

const message = {
  messageId: 'b7c1@mail.client.example',
  threadId: 'a1f0@mail.client.example',
  inReplyTo: 'a1f0@mail.client.example',
  references: ['a1f0@mail.client.example'],
  from: { address: 'camille.roux@client.example', name: 'Camille Roux' },
  sender: { verified: false },
  to: [{ address: 'support@atelier-marceau.example' }],
  cc: [],
  replyTo: [],
  subject: 'Re: Delivery of the oak table',
  date: '2026-11-16T09:12:00.000Z',
  text: 'Could the delivery move to Thursday?',
  truncated: false,
  attachments: [
    { name: 'floor-plan.pdf', contentType: 'application/pdf', size: 48_211, fileId: 'f-1' },
    { name: 'setup.exe', contentType: 'application/pdf', size: 1024, skipped: 'type-mismatch' },
  ],
}

describe('inboundEmailRelayResponseSchema', () => {
  const decode = Schema.decodeUnknownSync(inboundEmailRelayResponseSchema)

  test('reads a started message with its run and a skipped one with its reason', () => {
    expect(decode({ status: 'started', runId: 'run-1' })).toEqual({
      status: 'started',
      runId: 'run-1',
    })
    expect(decode({ status: 'skipped', reason: 'auto-reply' })).toEqual({
      status: 'skipped',
      reason: 'auto-reply',
    })
  })

  test('refuses a skip reason the decision does not name', () => {
    expect(() => decode({ status: 'skipped', reason: 'spam' })).toThrow()
  })
})

describe('inboundEmailDataSchema', () => {
  const decode = Schema.decodeUnknownSync(inboundEmailDataSchema)

  test('reads a parsed reply with a stored and a skipped attachment', () => {
    const data = decode(message)
    expect(data.threadId).toBe('a1f0@mail.client.example')
    expect(data.attachments.map((a) => a.skipped)).toEqual([undefined, 'type-mismatch'])
  })

  test('requires the sender verification to be stated', () => {
    const { sender: _sender, ...unstated } = message
    expect(() => decode(unstated)).toThrow()
  })
})

describe('admin export and erasure by address', () => {
  test('reads an export of one ledger row', () => {
    const exported = Schema.decodeSync(adminInboundEmailExportResponseSchema)({
      address: 'camille.roux@client.example',
      messages: [
        {
          id: '1',
          automation: 'support-inbox',
          messageId: 'b7c1@mail.client.example',
          threadId: 'a1f0@mail.client.example',
          from: 'camille.roux@client.example',
          subject: 'Re: Delivery of the oak table',
          size: 52_000,
          receivedAt: '2026-11-16T09:12:00.000Z',
          status: 'started',
          runId: 'run-1',
          attachments: [
            { name: 'floor-plan.pdf', contentType: 'application/pdf', size: 48_211, fileId: 'f-1' },
          ],
        },
      ],
    })
    expect(exported.messages).toHaveLength(1)
  })

  test('refuses an erasure without an address', () => {
    expect(() => Schema.decodeUnknownSync(adminInboundEmailEraseRequestSchema)({})).toThrow()
    expect(() => Schema.decodeSync(adminInboundEmailEraseRequestSchema)({ address: 'a' })).toThrow()
  })

  test('reads the counts an erasure answers', () => {
    expect(
      Schema.decodeSync(adminInboundEmailEraseResponseSchema)({
        erased: { messages: 3, files: 1, runs: 2 },
      }).erased.runs
    ).toBe(2)
  })
})

describe('an over-complex message, and an export by address', () => {
  test('reads a message skipped as too complex', () => {
    expect(
      Schema.decodeSync(inboundEmailRelayResponseSchema)({
        status: 'skipped',
        reason: 'too-complex',
      })
    ).toEqual({ status: 'skipped', reason: 'too-complex' })
  })

  test('takes the export address in a body, and refuses a body without one', () => {
    expect(
      Schema.decodeSync(adminInboundEmailExportRequestSchema)({
        address: 'camille.roux@client.example',
      }).address
    ).toBe('camille.roux@client.example')
    expect(() => Schema.decodeUnknownSync(adminInboundEmailExportRequestSchema)({})).toThrow()
  })
})
