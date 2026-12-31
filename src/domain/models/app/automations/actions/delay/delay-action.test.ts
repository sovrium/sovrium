/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DelayActionSchema } from './delay-action'
import { DelayQueueActionSchema } from './queue'
import { DelayWaitActionSchema } from './wait'
import { DelayWebhookActionSchema } from './webhook'

describe('DelayActionSchema', () => {
  test('should union exactly the declared delay operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = DelayActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(3)
    expect(arms[0]).toBe(DelayWaitActionSchema.ast)
    expect(arms[1]).toBe(DelayWebhookActionSchema.ast)
    expect(arms[2]).toBe(DelayQueueActionSchema.ast)
  })
})
