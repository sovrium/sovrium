/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { redactTriggerSecrets } from './trigger-secret-redaction'

describe('redactTriggerSecrets', () => {
  test('replaces every auth secret, the verify token and a top-level signing secret', () => {
    const listed = redactTriggerSecrets({
      type: 'webhook',
      method: 'POST',
      secret: 'whsec_literal',
      auth: { type: 'bearer', token: 't', key: 'k', secret: 's', password: 'p', username: 'u' },
      verification: { style: 'meta', verifyToken: 'literal-token' },
    })
    expect(listed).toEqual({
      type: 'webhook',
      method: 'POST',
      secret: '[redacted]',
      auth: {
        type: 'bearer',
        token: '[redacted]',
        key: '[redacted]',
        secret: '[redacted]',
        password: '[redacted]',
        username: '[redacted]',
      },
      verification: { style: 'meta', verifyToken: '[redacted]' },
    })
  })

  test('leaves a trigger with no secret field unchanged', () => {
    const trigger = { type: 'cron', expression: '0 9 * * *' }
    expect(redactTriggerSecrets(trigger)).toEqual(trigger)
  })

  test('adds no field the trigger did not declare', () => {
    const listed = redactTriggerSecrets({ type: 'webhook', auth: { type: 'bearer' } })
    expect(listed).toEqual({ type: 'webhook', auth: { type: 'bearer' } })
  })
})
