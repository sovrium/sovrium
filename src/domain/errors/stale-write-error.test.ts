/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { StaleWriteError } from './stale-write-error'

describe('StaleWriteError', () => {
  test('is an Error carrying its tag, name, message and record id', () => {
    const error = new StaleWriteError('record changed since it was read', '42')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('StaleWriteError')
    expect(error.name).toBe('StaleWriteError')
    expect(error.message).toBe('record changed since it was read')
    expect(error.recordId).toBe('42')
  })

  test('carries no cause, so a 409 can never surface SQL text', () => {
    expect(new StaleWriteError('stale', '42').cause).toBeUndefined()
  })
})
