/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TransitionRuleSchema, TransitionStepSchema } from './rules-transition'

const decode = Schema.decodeUnknownSync(TransitionRuleSchema)

const FLOW = {
  name: 'invoice-status-flow',
  kind: 'transition',
  field: 'status',
  allow: [
    { from: 'draft', to: ['validated'] },
    { from: 'validated', to: ['paid', 'draft'] },
    { from: '*', to: ['cancelled'] },
  ],
} as const

describe('TransitionRuleSchema', () => {
  test('accepts a field and its allowed moves, the wildcard included', () => {
    expect(decode(FLOW)).toEqual(FLOW)
  })

  test('accepts initial values, a message and exempt roles', () => {
    const flow = {
      ...FLOW,
      initial: ['draft'],
      message: 'An invoice moves draft → validated → paid.',
      exemptRoles: ['accountant'],
    }
    expect(decode(flow)).toEqual(flow)
  })

  test('refuses a transition with no allowed move', () => {
    expect(() => decode({ ...FLOW, allow: [] })).toThrow()
  })

  test('refuses a transition with no field', () => {
    const { field: _field, ...withoutField } = FLOW
    expect(() => decode(withoutField)).toThrow()
  })

  test('refuses an empty initial list', () => {
    expect(() => decode({ ...FLOW, initial: [] })).toThrow()
  })
})

describe('TransitionStepSchema', () => {
  test('refuses a step that moves nowhere', () => {
    expect(() => Schema.decodeSync(TransitionStepSchema)({ from: 'draft', to: [] })).toThrow()
  })

  test('refuses an empty from', () => {
    expect(() => Schema.decodeSync(TransitionStepSchema)({ from: '', to: ['paid'] })).toThrow()
  })
})
