/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConsentPurposesSchema } from './purposes'

const decode = Schema.decodeUnknownSync(ConsentPurposesSchema)

const purpose = (id: string) => ({
  id,
  label: `$t:consent.${id}.label`,
  description: `$t:consent.${id}.description`,
})

describe('ConsentPurposesSchema', () => {
  test('decodes several purposes', () => {
    expect(decode([purpose('analytics'), purpose('support-chat')]).map((p) => p.id)).toEqual([
      'analytics',
      'support-chat',
    ])
  })

  test('refuses an empty list', () => {
    expect(() => decode([])).toThrow()
  })

  test('refuses a purpose id declared twice', () => {
    expect(() => decode([purpose('analytics'), purpose('analytics')])).toThrow(/unique/)
  })

  test('refuses an id that is not lowercase letters, digits and hyphens', () => {
    expect(() => decode([purpose('Support Chat')])).toThrow()
    expect(() => decode([purpose('1st-party')])).toThrow()
  })

  test('refuses an empty label or description', () => {
    expect(() => decode([{ id: 'analytics', label: '', description: 'Measure visits.' }])).toThrow()
    expect(() => decode([{ id: 'analytics', label: 'Measurement', description: '' }])).toThrow()
  })
})
