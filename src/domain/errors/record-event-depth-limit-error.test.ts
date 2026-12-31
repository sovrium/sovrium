/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RecordEventDepthLimitError } from './record-event-depth-limit-error'

describe('RecordEventDepthLimitError', () => {
  test('is an Error carrying its tag, name and the refusal sentence', () => {
    const error = new RecordEventDepthLimitError('Stopped a record-event loop: past the limit.')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('RecordEventDepthLimitError')
    expect(error.name).toBe('RecordEventDepthLimitError')
    expect(error.message).toBe('Stopped a record-event loop: past the limit.')
  })

  test('carries no cause', () => {
    expect(new RecordEventDepthLimitError('stopped').cause).toBeUndefined()
  })
})
