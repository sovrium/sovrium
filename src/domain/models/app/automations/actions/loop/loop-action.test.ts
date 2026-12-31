/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LoopActionSchema } from './loop-action'

describe('LoopActionSchema', () => {
  const decode = Schema.decodeUnknownSync(LoopActionSchema)
  const step = {
    name: 'step',
    type: 'loop',
    operator: 'each',
    props: {
      items: '{{trigger.data.users}}',
      actions: [
        {
          name: 'notify',
          type: 'email',
          operator: 'send',
          props: { to: 'a@example.com', subject: 'Hi', body: 'Hello' },
        },
      ],
    },
  }

  test('decodes the each step', () => {
    const result = decode(step)
    expect(result.type).toBe('loop')
    expect(result.operator).toBe('each')
  })

  test('refuses any other loop operator — each and repeat are the only ones declared', () => {
    expect(() => decode({ ...step, operator: 'while' })).toThrow()
  })

  test('refuses a step of another action type', () => {
    expect(() => decode({ ...step, type: 'webhook' })).toThrow()
  })
})
