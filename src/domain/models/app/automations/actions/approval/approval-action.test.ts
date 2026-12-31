/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ApprovalActionSchema } from './approval-action'

describe('ApprovalActionSchema', () => {
  const decode = Schema.decodeUnknownSync(ApprovalActionSchema)
  const step = {
    name: 'step',
    type: 'approval',
    operator: 'request',
    props: { approvers: 'all-admins', message: 'Please approve' },
  }

  test('decodes the request step', () => {
    const result = decode(step)
    expect(result.type).toBe('approval')
    expect(result.operator).toBe('request')
  })

  test('refuses any other approval operator — request is the only one declared', () => {
    expect(() => decode({ ...step, operator: 'grant' })).toThrow('["operator"]')
  })

  test('refuses a step of another action type', () => {
    expect(() => decode({ ...step, type: 'webhook' })).toThrow('["type"]')
  })
})
