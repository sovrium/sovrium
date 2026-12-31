/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { EmailStatsActionSchema } from './stats'

describe('EmailStatsActionSchema', () => {
  const decode = Schema.decodeUnknownSync(EmailStatsActionSchema)
  const base = { name: 'countBroadcast', type: 'email', operator: 'stats' }

  test('decodes a campaign, a category, or both', () => {
    expect(
      decode({ ...base, props: { campaign: 'broadcast-{{trigger.data.id}}' } }).props.campaign
    ).toBe('broadcast-{{trigger.data.id}}')
    expect(decode({ ...base, props: { category: 'newsletter' } }).props.category).toBe('newsletter')
    expect(
      decode({ ...base, props: { campaign: 'spring', category: 'newsletter' } }).operator
    ).toBe('stats')
  })

  test('refuses a step naming neither', () => {
    expect(() => decode({ ...base, props: {} })).toThrow('needs `campaign`, `category` or both')
  })
})
