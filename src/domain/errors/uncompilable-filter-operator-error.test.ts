/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UncompilableFilterOperatorError } from './uncompilable-filter-operator-error'

describe('UncompilableFilterOperatorError', () => {
  test('is an Error carrying its tag, name, message and operator', () => {
    const error = new UncompilableFilterOperatorError('no such operator', 'notEqual')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('UncompilableFilterOperatorError')
    expect(error.name).toBe('UncompilableFilterOperatorError')
    expect(error.message).toBe('no such operator')
    expect(error.operator).toBe('notEqual')
    expect(error.field).toBeUndefined()
  })

  test('carries the field when the refusal knows it', () => {
    expect(new UncompilableFilterOperatorError('no', 'neq', 'status').field).toBe('status')
  })
})
