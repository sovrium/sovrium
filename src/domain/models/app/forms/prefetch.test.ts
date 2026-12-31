/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormPrefetchSchema } from './prefetch'

const decode = Schema.decodeUnknownSync(FormPrefetchSchema)

describe('FormPrefetchSchema', () => {
  test('accepts the respondent’s own record and her earlier submissions', () => {
    const prefetch = decode({
      record: {
        table: 'members',
        match: { email: '$user.email' },
        fields: { phone: 'phone', company: 'company_name' },
      },
      earlierSubmission: { limit: 3, labelField: 'event_name' },
    })
    expect(prefetch.record?.table).toBe('members')
    expect(prefetch.earlierSubmission?.limit).toBe(3)
  })

  test('refuses a match on a query parameter or a literal, which would let anyone read a record', () => {
    expect(() =>
      decode({
        record: { table: 'members', match: { email: '$query.email' }, fields: { phone: 'phone' } },
      })
    ).toThrow()
    expect(() =>
      decode({
        record: {
          table: 'members',
          match: { email: 'ana@example.org' },
          fields: { phone: 'phone' },
        },
      })
    ).toThrow()
  })

  test('refuses a match on two columns, no question filled, and an empty prefetch', () => {
    expect(() =>
      decode({
        record: {
          table: 'members',
          match: { email: '$user.email', name: '$user.name' },
          fields: { phone: 'phone' },
        },
      })
    ).toThrow()
    expect(() =>
      decode({ record: { table: 'members', match: { email: '$user.email' }, fields: {} } })
    ).toThrow()
    expect(() => decode({})).toThrow()
  })

  test('refuses an earlier-submission list longer than 20', () => {
    expect(() => decode({ earlierSubmission: { limit: 21 } })).toThrow()
  })
})
