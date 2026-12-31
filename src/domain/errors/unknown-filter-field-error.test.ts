/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UnknownFilterFieldError } from './unknown-filter-field-error'

describe('UnknownFilterFieldError', () => {
  test('is an Error carrying its tag, name and message', () => {
    const error = new UnknownFilterFieldError('unknown filter field', 'nope')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('UnknownFilterFieldError')
    expect(error.name).toBe('UnknownFilterFieldError')
    expect(error.message).toBe('unknown filter field')
  })

  test('requires the unresolvable field, so a caller need not re-parse it', () => {
    const error = new UnknownFilterFieldError('unknown filter field', 'assignee')

    expect(error.field).toBe('assignee')
  })
})
