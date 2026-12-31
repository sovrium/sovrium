/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { WebhookResponseActionSchema } from './response'
import { WebhookSendActionSchema } from './send'
import { WebhookActionSchema } from './webhook-action'

describe('WebhookActionSchema', () => {
  test('should union exactly the declared webhook operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = WebhookActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(2)
    expect(arms[0]).toBe(WebhookSendActionSchema.ast)
    expect(arms[1]).toBe(WebhookResponseActionSchema.ast)
  })
})
