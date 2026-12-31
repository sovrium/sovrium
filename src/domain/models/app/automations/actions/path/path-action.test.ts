/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PathActionSchema } from './path-action'

describe('PathActionSchema', () => {
  const decode = Schema.decodeUnknownSync(PathActionSchema)
  const step = {
    name: 'step',
    type: 'path',
    operator: 'branch',
    props: {
      paths: [
        {
          name: 'admin-path',
          condition: {
            conditions: [{ field: '{{trigger.data.role}}', operator: 'equals', value: 'admin' }],
          },
          actions: [
            {
              name: 'alert',
              type: 'email',
              operator: 'send',
              props: { to: 'admin@example.com', subject: 'Alert', body: 'Event' },
            },
          ],
        },
        {
          name: 'default-path',
          actions: [
            {
              name: 'notify',
              type: 'email',
              operator: 'send',
              props: { to: 'a@example.com', subject: 'Hi', body: 'Hello' },
            },
          ],
        },
      ],
    },
  }

  test('decodes the branch step', () => {
    const result = decode(step)
    expect(result.type).toBe('path')
    expect(result.operator).toBe('branch')
  })

  test('refuses any other path operator — branch is the only one declared', () => {
    expect(() => decode({ ...step, operator: 'switch' })).toThrow('["operator"]')
  })

  test('refuses a step of another action type', () => {
    expect(() => decode({ ...step, type: 'webhook' })).toThrow('["type"]')
  })
})
