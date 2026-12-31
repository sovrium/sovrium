/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EmailSuppressActionSchema } from './suppress'

describe('EmailSuppressActionSchema', () => {
  const decode = Schema.decodeUnknownSync(EmailSuppressActionSchema)
  const base = { name: 'recordBounce', type: 'email', operator: 'suppress' }

  test('decodes a bounce for every category, linked to the reported message', () => {
    const result = decode({
      ...base,
      props: {
        address: '{{trigger.data.body.data.to}}',
        reason: 'bounce',
        messageId: '{{trigger.data.body.data.message_id}}',
      },
    })
    expect(result.props.reason).toBe('bounce')
    expect(result.props.category).toBeUndefined()
  })

  test('decodes an unsubscribe for one category', () => {
    expect(
      decode({
        ...base,
        props: { address: 'a@example.com', reason: 'unsubscribe', category: 'newsletter' },
      }).props.category
    ).toBe('newsletter')
  })

  test('refuses an unknown reason and a missing address', () => {
    expect(() =>
      decode({ ...base, props: { address: 'a@example.com', reason: 'deferred' } })
    ).toThrow()
    expect(() => decode({ ...base, props: { reason: 'bounce' } })).toThrow()
  })
})
