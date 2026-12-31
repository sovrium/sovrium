/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FlowActionSchema } from './flow-action'

describe('FlowActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FlowActionSchema)
  const step = {
    name: 'step',
    type: 'flow',
    operator: 'stop',
    props: { message: 'Done', status: 'error' },
  }

  test('decodes the stop step', () => {
    const result = decode(step)
    expect(result.type).toBe('flow')
    expect(result.operator).toBe('stop')
  })

  test('decodes the goto step', () => {
    const result = decode({
      name: 'pollAgain',
      type: 'flow',
      operator: 'goto',
      props: {
        step: 'checkExport',
        condition: {
          conditions: [{ field: '{{checkExport.status}}', operator: 'notEquals', value: 'ready' }],
        },
      },
    })
    expect(result.operator).toBe('goto')
  })

  test('refuses any other flow operator — stop and goto are the only ones declared', () => {
    expect(() => decode({ ...step, operator: 'pause' })).toThrow()
  })

  test('refuses a step of another action type', () => {
    expect(() => decode({ ...step, type: 'webhook' })).toThrow()
  })
})
