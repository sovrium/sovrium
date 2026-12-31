/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ServerReloadError } from './server-reload-error'

describe('ServerReloadError', () => {
  test('carries its tag and the cause it was built with', () => {
    const cause = new Error('the watched app failed to rebuild')
    const error = new ServerReloadError(cause)
    expect(error).toBeInstanceOf(ServerReloadError)
    expect(error._tag).toBe('ServerReloadError')
    expect(error.cause).toBe(cause)
  })
})
