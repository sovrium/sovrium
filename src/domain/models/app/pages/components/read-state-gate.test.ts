/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { READ_STATES, ReadStateGateSchema, ReadStateSchema } from './read-state-gate'

/** Decodes as boot does: an unknown key is an error, not a silent drop. */
const decodeGate = (input: unknown) =>
  Schema.decodeUnknownSync(ReadStateGateSchema)(input, { onExcessProperty: 'error' })

describe('ReadStateSchema', () => {
  test('accepts exactly the four read states', () => {
    expect(READ_STATES).toEqual(['loading', 'failed', 'empty', 'nonEmpty'])
    for (const state of READ_STATES) {
      expect(Schema.decodeSync(ReadStateSchema)(state)).toBe(state)
    }
  })

  test('refuses a state outside the set, in either spelling', () => {
    expect(() => Schema.decodeUnknownSync(ReadStateSchema)('error')).toThrow()
    expect(() => Schema.decodeUnknownSync(ReadStateSchema)('non-empty')).toThrow()
  })
})

describe('ReadStateGateSchema', () => {
  test('decodes a gate over one component with a single state', () => {
    expect(decodeGate({ component: 'pending-erasures', state: 'nonEmpty' })).toEqual({
      component: 'pending-erasures',
      state: 'nonEmpty',
    })
  })

  test('decodes a gate over a channel with a list of states', () => {
    expect(decodeGate({ channel: 'quotes', state: ['loading', 'failed'] })).toEqual({
      channel: 'quotes',
      state: ['loading', 'failed'],
    })
  })

  test('refuses a gate naming both a component and a channel', () => {
    expect(() =>
      decodeGate({ component: 'quotes-grid', channel: 'quotes', state: 'failed' })
    ).toThrow()
  })

  test('refuses a gate naming no source, or no state', () => {
    expect(() => decodeGate({ state: 'failed' })).toThrow()
    expect(() => decodeGate({ component: 'quotes-grid' })).toThrow()
  })

  test('refuses an empty source name and an empty list of states', () => {
    expect(() => decodeGate({ component: '', state: 'failed' })).toThrow()
    expect(() => decodeGate({ channel: 'quotes', state: [] })).toThrow()
  })

  test('refuses an unknown state inside a list', () => {
    expect(() => decodeGate({ channel: 'quotes', state: ['failed', 'stale'] })).toThrow()
  })
})
