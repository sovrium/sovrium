/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FlowStopActionSchema } from './stop'

describe('FlowStopActionSchema', () => {
  test('should accept minimal input (all props optional)', () => {
    const input = {
      name: 'halt',
      type: 'flow',
      operator: 'stop',
      props: {},
    }
    const result = Schema.decodeUnknownSync(FlowStopActionSchema)(input)
    expect(result.props.message).toBeUndefined()
    expect(result.props.status).toBeUndefined()
  })

  test('should accept with message, status, and output', () => {
    const input = {
      name: 'halt',
      type: 'flow',
      operator: 'stop',
      props: {
        message: 'Validation failed: {{trigger.data.reason}}',
        status: 'error',
        output: { code: 'VALIDATION_ERROR', detail: 'Missing required field' },
      },
    }
    const result = Schema.decodeUnknownSync(FlowStopActionSchema)(input)
    expect(result.props.message).toBe('Validation failed: {{trigger.data.reason}}')
    expect(result.props.status).toBe('error')
    expect(result.props.output?.code).toBe('VALIDATION_ERROR')
  })

  test('should accept status = success', () => {
    const input = {
      name: 'done',
      type: 'flow',
      operator: 'stop',
      props: { status: 'success', message: 'All done' },
    }
    const result = Schema.decodeUnknownSync(FlowStopActionSchema)(input)
    expect(result.props.status).toBe('success')
  })
})
