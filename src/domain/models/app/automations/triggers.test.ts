/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MAX_TRIGGERS, MIN_TRIGGERS, TriggerListSchema } from './triggers'

const decode = Schema.decodeUnknownSync(TriggerListSchema)

describe('TriggerListSchema', () => {
  test('decodes named entries of the trigger union, in order', () => {
    expect(
      decode([
        { name: 'nightly', type: 'cron', expression: '0 2 * * *' },
        { name: 'warehouse', type: 'webhook', method: 'POST' },
      ]).map((trigger) => trigger.name)
    ).toEqual(['nightly', 'warehouse'])
  })

  test('refuses an entry that is no trigger', () => {
    expect(() => decode([{ name: 'nightly', type: 'sundial' }])).toThrow()
  })

  test('bounds the list at 1 to 10 entries', () => {
    expect([MIN_TRIGGERS, MAX_TRIGGERS]).toEqual([1, 10])
  })
})
