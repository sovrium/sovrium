/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EmailActionSchema } from './email-action'

describe('EmailActionSchema', () => {
  const decode = Schema.decodeUnknownSync(EmailActionSchema)
  const step = {
    name: 'step',
    type: 'email',
    operator: 'send',
    props: { to: 'a@example.com', subject: 'Welcome', body: 'Hello' },
  }

  test('decodes the send step', () => {
    const result = decode(step)
    expect(result.type).toBe('email')
    expect(result.operator).toBe('send')
  })

  test('decodes the suppress and stats steps', () => {
    expect(
      decode({
        name: 'bounce',
        type: 'email',
        operator: 'suppress',
        props: { address: '{{trigger.data.body.email}}', reason: 'bounce' },
      }).operator
    ).toBe('suppress')
    expect(
      decode({ name: 'count', type: 'email', operator: 'stats', props: { category: 'newsletter' } })
        .operator
    ).toBe('stats')
  })

  test('refuses any other email operator — send, suppress and stats are the ones declared', () => {
    expect(() => decode({ ...step, operator: 'sendBulk' })).toThrow()
  })

  test('refuses a step of another action type', () => {
    expect(() => decode({ ...step, type: 'webhook' })).toThrow()
  })
})
