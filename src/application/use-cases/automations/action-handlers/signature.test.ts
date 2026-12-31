/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { handleSignatureCancel, handleSignatureSend } from './signature'
import { defaultActionHandlers } from '.'

describe('signature steps', () => {
  test('both keys are registered, so dispatch never reaches the missing-handler fallback', () => {
    expect(defaultActionHandlers.get('signature/send')).toBe(handleSignatureSend)
    expect(defaultActionHandlers.get('signature/cancel')).toBe(handleSignatureCancel)
  })
})
