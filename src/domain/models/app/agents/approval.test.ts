/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentApprovalSchema, AgentApprovalEscalationSchema } from './approval'

describe('AgentApprovalEscalationSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentApprovalEscalationSchema)

  test('accepts valid escalation', () => {
    const result = decode({ after: 300, to: 'admin' })
    expect(result.after).toBe(300)
    expect(result.to).toBe('admin')
  })

  test('rejects non-positive after', () => {
    expect(() => decode({ after: 0, to: 'admin' })).toThrow()
  })

  test('rejects empty to', () => {
    expect(() => decode({ after: 300, to: '' })).toThrow()
  })
})

describe('AgentApprovalSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentApprovalSchema)

  test('accepts empty config (all fields optional)', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  test('accepts mode none', () => {
    const result = decode({ mode: 'none' })
    expect(result.mode).toBe('none')
  })

  test('accepts selective mode with required actions', () => {
    const result = decode({
      mode: 'selective',
      required: ['record.delete', 'email.send'],
      timeout: 7200,
    })
    expect(result.required).toEqual(['record.delete', 'email.send'])
    expect(result.timeout).toBe(7200)
  })

  test('accepts approval with escalation', () => {
    const result = decode({
      mode: 'all',
      escalation: { after: 600, to: 'admin' },
    })
    expect(result.escalation?.after).toBe(600)
  })

  test('rejects invalid mode', () => {
    expect(() => decode({ mode: 'auto' })).toThrow()
  })
})
