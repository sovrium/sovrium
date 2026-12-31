/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ServerStopError } from './server-stop-error'

describe('ServerStopError', () => {
  test('carries its tag and the cause it was built with', () => {
    const cause = new Error('server.stop() rejected')
    const error = new ServerStopError(cause)
    expect(error).toBeInstanceOf(ServerStopError)
    expect(error._tag).toBe('ServerStopError')
    expect(error.cause).toBe(cause)
  })
})
