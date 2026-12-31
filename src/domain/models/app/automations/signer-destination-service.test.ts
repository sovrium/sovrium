/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chainRecordKey,
  mailChainWrites,
  signerDestinationDerived,
} from './signer-destination-service'

const record = { table: 'contracts', id: '7' }
const wroteIt = { written: new Set([chainRecordKey('contracts', '7')]) }
const neverWrote = { written: new Set<string>() }

describe('signerDestinationDerived', () => {
  test('a signer read from a record the chain wrote is refused', () => {
    expect(signerDestinationDerived({ email: '$record.client_email' }, record, wroteIt)).toBe(true)
    expect(
      signerDestinationDerived(
        { email: 'legal@example.com', phone: '$record.phone' },
        record,
        wroteIt
      )
    ).toBe(true)
  })

  test('a signer written in the flow is sent, whoever wrote the record', () => {
    expect(signerDestinationDerived({ email: 'legal@example.com' }, record, wroteIt)).toBe(false)
  })

  test('a signer read from a record the chain never wrote is sent', () => {
    expect(signerDestinationDerived({ email: '$record.client_email' }, record, neverWrote)).toBe(
      false
    )
    const other = { table: 'contracts', id: '8' }
    expect(signerDestinationDerived({ email: '$record.client_email' }, other, wroteIt)).toBe(false)
  })
})

describe('mailChainWrites', () => {
  const actions = [
    { name: 'made', type: 'record', operator: 'create', props: { table: 'contracts' } },
    { name: 'changed', type: 'record', operator: 'update', props: { table: 'contracts' } },
    { name: 'looked', type: 'record', operator: 'read', props: { table: 'contracts' } },
    {
      name: 'each',
      type: 'loop',
      operator: 'each',
      props: {
        items: '{{trigger.data.cc}}',
        actions: [{ name: 'kept', type: 'record', operator: 'upsert', props: { table: 'people' } }],
      },
    },
  ]

  test('the ids its own record writes answered, nested steps included; never what it only read', () => {
    const chain = mailChainWrites({
      actions,
      previousSteps: {
        made: { id: 3 },
        changed: { updated: 2, ids: ['4', '5'] },
        looked: { id: 9 },
        kept: { operation: 'created', id: '11' },
      },
      triggers: [{ type: 'email' }],
      triggerData: {},
    })
    expect([...chain.written].toSorted()).toEqual(
      [
        chainRecordKey('contracts', '3'),
        chainRecordKey('contracts', '4'),
        chainRecordKey('contracts', '5'),
        chainRecordKey('people', '11'),
      ].toSorted()
    )
  })

  test('a record automation counts the record whose marked write started it', () => {
    const chain = mailChainWrites({
      actions: [],
      previousSteps: {},
      triggers: [{ type: 'record', table: 'contracts' }],
      triggerData: { record: { id: 7 } },
    })
    expect(chain.written.has(chainRecordKey('contracts', '7'))).toBe(true)
  })

  test('another trigger’s record data is never counted', () => {
    const chain = mailChainWrites({
      actions: [],
      previousSteps: {},
      triggers: [{ type: 'automation-call' }],
      triggerData: { record: { id: 7 } },
    })
    expect(chain.written.size).toBe(0)
  })
})

describe('what the mark handed the run', () => {
  test('a called child counts the records its parent wrote and handed it', () => {
    const chain = mailChainWrites({
      actions: [],
      previousSteps: {},
      triggers: [{ type: 'automation-call' }],
      triggerData: { input: { contractId: 7 } },
      inherited: { writes: [chainRecordKey('contracts', '7')] },
    })
    expect(signerDestinationDerived({ email: '$record.client_email' }, record, chain)).toBe(true)
  })

  test('a chain whose writes are unknown fails closed on every record reference', () => {
    const chain = mailChainWrites({
      actions: [],
      previousSteps: {},
      triggers: [],
      triggerData: {},
      inherited: { writesUnknown: true },
    })
    expect(signerDestinationDerived({ email: '$record.client_email' }, record, chain)).toBe(true)
    expect(signerDestinationDerived({ email: 'legal@example.com' }, record, chain)).toBe(false)
  })
})
