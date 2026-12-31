/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSystemReadFailed, SystemReadFailedError } from './system-read-failed-error'

describe('SystemReadFailedError', () => {
  test('is an Error carrying its tag and name, and no cause', () => {
    const error = new SystemReadFailedError('/api/ledger')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('SystemReadFailedError')
    expect(error.name).toBe('SystemReadFailedError')
    expect(error.cause).toBeUndefined()
  })

  test('is told apart from any other rejection', () => {
    expect(isSystemReadFailed(new SystemReadFailedError('/api/ledger'))).toBe(true)
    expect(isSystemReadFailed(new Error('refused'))).toBe(false)
    expect(isSystemReadFailed(undefined)).toBe(false)
  })

  test('says whether the read was only waited for no longer, and still runs', () => {
    expect(new SystemReadFailedError('/api/ledger').stillReading).toBe(false)
    const unwaited = new SystemReadFailedError('/api/ledger', true)
    expect(unwaited.stillReading).toBe(true)
    expect(isSystemReadFailed(unwaited)).toBe(true)
  })
})
