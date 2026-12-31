/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EmailActionSchema } from './email-action'
import { EmailUnsuppressActionSchema } from './unsuppress'

describe('EmailUnsuppressActionSchema', () => {
  const decode = Schema.decodeUnknownSync(EmailUnsuppressActionSchema)
  const base = { name: 'putBack', type: 'email', operator: 'unsuppress' }

  test('decodes an address put back on one category', () => {
    const result = decode({
      ...base,
      props: { address: '{{trigger.data.email}}', category: 'digest' },
    })
    expect(result.props.category).toBe('digest')
    expect(result.props.force).toBeUndefined()
  })

  test('decodes a forced lift of every entry of an address', () => {
    expect(
      decode({ ...base, props: { address: 'ann@example.com', force: true } }).props.force
    ).toBe(true)
  })

  test('refuses a missing address, a non-boolean force and a category that is not a slug', () => {
    expect(() => decode({ ...base, props: { category: 'digest' } })).toThrow()
    expect(() => decode({ ...base, props: { address: 'a@example.com', force: 'yes' } })).toThrow()
    expect(() =>
      decode({ ...base, props: { address: 'a@example.com', category: 'Weekly Digest!' } })
    ).toThrow()
  })

  test('is one of the email operators', () => {
    const decoded = Schema.decodeUnknownSync(EmailActionSchema)({
      ...base,
      props: { address: 'ann@example.com' },
    })
    expect(decoded.operator).toBe('unsuppress')
  })
})
