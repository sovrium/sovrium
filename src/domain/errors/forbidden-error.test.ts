/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ForbiddenError } from './forbidden-error'

describe('ForbiddenError', () => {
  test('is an Error carrying its tag, name and message', () => {
    const error = new ForbiddenError('not allowed')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('ForbiddenError')
    expect(error.name).toBe('ForbiddenError')
    expect(error.message).toBe('not allowed')
  })
})
