/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DateDependencyLimitError } from './date-dependency-limit-error'

describe('DateDependencyLimitError', () => {
  test('is an Error carrying its tag, name and the refusal sentence', () => {
    const error = new DateDependencyLimitError('too many moves')
    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('DateDependencyLimitError')
    expect(error.name).toBe('DateDependencyLimitError')
    expect(error.message).toBe('too many moves')
  })
})
