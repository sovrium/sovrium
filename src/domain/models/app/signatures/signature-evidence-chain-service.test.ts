/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chainEventAfter,
  chainEventsAfter,
  contactCommitmentValue,
  emptyChainHead,
  eventCanonicalBytes,
  evidenceKeepUntil,
  GENESIS_PREVIOUS_HASH,
  isCommitmentSalt,
  isTerminalRequestStatus,
  opensCommitment,
  parseCanonicalEvent,
  sha256Hex,
  subjectCommitment,
  verifyChainEvents,
} from './signature-evidence-chain-service'

const SALT = 'a'.repeat(32)
const AT = '2026-11-03T10:00:00.000Z'

const REQUEST_ID = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c'

const chain = chainEventsAfter(emptyChainHead(REQUEST_ID), [
  { type: 'sent', at: AT, data: { signers: 2 } },
  { type: 'signed', at: AT, signer: 'employee', data: { method: 'typed' } },
  { type: 'completed', at: AT, data: {} },
]).map(({ event }) => event)

describe('chainEventAfter', () => {
  test('numbers the first event 1 and links it to the genesis hash', () => {
    const { event, canonicalBytes } = chainEventAfter(emptyChainHead(REQUEST_ID), {
      ...{ type: 'sent', at: AT },
      data: {},
    })
    expect(event.seq).toBe(1)
    expect(event.prevHash).toBe(GENESIS_PREVIOUS_HASH)
    expect(event.hash).toBe(sha256Hex(canonicalBytes))
    expect(new TextDecoder().decode(canonicalBytes)).toBe(
      `{"at":"${AT}","data":{},"prevHash":"${GENESIS_PREVIOUS_HASH}","requestId":"${REQUEST_ID}","seq":1,"type":"sent"}`
    )
  })

  test('links each event to the hash of the one before', () => {
    expect(chain.map((event) => event.seq)).toEqual([1, 2, 3])
    expect(chain[1]?.prevHash).toBe(chain[0]?.hash)
    expect(chain[2]?.prevHash).toBe(chain[1]?.hash)
  })
})

describe('verifyChainEvents', () => {
  test('passes an untouched chain', () => {
    expect(verifyChainEvents(REQUEST_ID, chain)).toEqual({ valid: true })
  })

  test('fails an event whose instant was rewritten in place', () => {
    const edited = chain.map((event) =>
      event.seq === 2 ? { ...event, at: '2026-01-01T09:00:00.000Z' } : event
    )
    expect(verifyChainEvents(REQUEST_ID, edited)).toEqual({
      valid: false,
      detail: 'event 2 does not match its hash',
    })
  })

  test('fails a chain whose event was rehashed, since the next one no longer links to it', () => {
    const second = chain[1]
    if (second === undefined) throw new Error('fixture')
    const rewritten = { ...second, data: { method: 'drawn' } }
    const rehashed = {
      ...rewritten,
      hash: sha256Hex(eventCanonicalBytes(REQUEST_ID, rewritten, second.prevHash)),
    }
    expect(verifyChainEvents(REQUEST_ID, [chain[0]!, rehashed, chain[2]!])).toEqual({
      valid: false,
      detail: 'event 3 does not link to the event before it',
    })
  })

  test('fails a chain read as another request’s: the request id is inside every hash', () => {
    expect(verifyChainEvents('0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5d', chain)).toEqual({
      valid: false,
      detail: 'event 1 does not match its hash',
    })
  })

  test('fails a chain with an event removed or none at all', () => {
    expect(verifyChainEvents(REQUEST_ID, [chain[0]!, chain[2]!]).valid).toBe(false)
    expect(verifyChainEvents(REQUEST_ID, []).valid).toBe(false)
  })
})

describe('parseCanonicalEvent', () => {
  test('reads back the event its canonical bytes spell', () => {
    const first = chain[0]!
    expect(parseCanonicalEvent(eventCanonicalBytes(REQUEST_ID, first, first.prevHash))).toEqual({
      ...{ seq: 1, type: 'sent', at: AT },
      ...{ data: { signers: 2 }, prevHash: GENESIS_PREVIOUS_HASH },
    })
  })

  test('refuses bytes that are not one canonical event', () => {
    expect(parseCanonicalEvent(new TextEncoder().encode('not json'))).toBeUndefined()
    expect(parseCanonicalEvent(new TextEncoder().encode('{"seq":"1"}'))).toBeUndefined()
  })
})

describe('commitments', () => {
  test('a commitment opens with its value and salt only', () => {
    const commitment = subjectCommitment('email', 'ada@example.com', SALT)
    expect(
      opensCommitment(commitment, { field: 'email', value: 'ada@example.com', salt: SALT })
    ).toBe(true)
    expect(
      opensCommitment(commitment, {
        field: 'email',
        value: 'ada@example.com',
        salt: 'b'.repeat(32),
      })
    ).toBe(false)
    expect(
      opensCommitment(commitment, { field: 'name', value: 'ada@example.com', salt: SALT })
    ).toBe(false)
  })

  test('the commitment does not carry the value in clear', () => {
    expect(subjectCommitment('email', 'ada@example.com', SALT)).not.toContain('ada')
  })

  test('the contact value spells address and phone the same way every time', () => {
    expect(contactCommitmentValue({ email: 'ada@example.com' })).toBe(
      '{"email":"ada@example.com","phone":""}'
    )
  })

  test('a salt is 16 bytes or more of hex', () => {
    expect(isCommitmentSalt(SALT)).toBe(true)
    expect(isCommitmentSalt('abc')).toBe(false)
  })
})

describe('evidenceKeepUntil', () => {
  test('adds the keep duration to the end of the request, a year being 365 days', () => {
    const ended = Date.parse(AT)
    expect(evidenceKeepUntil(ended, '6y')).toBe(ended + 6 * 365 * 86_400_000)
    expect(evidenceKeepUntil(ended, '30d')).toBe(ended + 30 * 86_400_000)
  })

  test('answers nothing for a keep that is not a duration', () => {
    expect(evidenceKeepUntil(0, 'forever')).toBeUndefined()
  })
})

describe('isTerminalRequestStatus', () => {
  test('completed, declined, cancelled and expired end a request', () => {
    expect(['completed', 'declined', 'cancelled', 'expired'].every(isTerminalRequestStatus)).toBe(
      true
    )
    expect(['pending', 'signing', 'sealing'].some(isTerminalRequestStatus)).toBe(false)
  })
})
