/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EngineFailureError, isEngineFailureError } from './engine-failure-error'

describe('EngineFailureError', () => {
  test('keeps the original failure beside the message, not as its cause', () => {
    const original = new TypeError('boom')
    const error = new EngineFailureError('Sovrium failed to build: boom', original)
    expect(error.message).toBe('Sovrium failed to build: boom')
    expect(error.failure).toBe(original)
    expect(error.cause).toBeUndefined()
    expect(error.name).toBe('Error')
    expect(isEngineFailureError(error)).toBe(true)
    expect(isEngineFailureError(original)).toBe(false)
  })
})
