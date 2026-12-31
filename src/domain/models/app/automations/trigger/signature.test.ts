/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SIGNATURE_TRIGGER_EVENTS, SignatureTriggerSchema } from './signature'

const decode = (value: unknown) => Schema.decodeUnknownSync(SignatureTriggerSchema)(value)

describe('SignatureTriggerSchema', () => {
  test('accepts every request event', () => {
    for (const event of SIGNATURE_TRIGGER_EVENTS) {
      expect(decode({ type: 'signature', flow: 'nda', event }).event).toBe(event)
    }
  })

  test('refuses an unknown event and a missing flow', () => {
    expect(() => decode({ type: 'signature', flow: 'nda', event: 'viewed' })).toThrow()
    expect(() => decode({ type: 'signature', event: 'signed' })).toThrow()
  })
})
