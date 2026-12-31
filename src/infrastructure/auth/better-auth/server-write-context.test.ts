/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { tryGetCurrentAuthEndpointContext } from '@better-auth/core/context'
import { describe, expect, test } from 'bun:test'
import { runAsServerWrite } from './server-write-context'

describe('runAsServerWrite', () => {
  test('runs the write inside an endpoint context carrying the engine context', async () => {
    const engine = { options: { user: {} }, marker: 'engine' }
    const seen = await runAsServerWrite(engine, async () => tryGetCurrentAuthEndpointContext())
    expect(seen?.context).toBe(engine as never)
  })

  test('the context carries no request, path or body: the server writes on its own', async () => {
    const seen = await runAsServerWrite({}, async () => tryGetCurrentAuthEndpointContext())
    expect(seen?.request).toBeUndefined()
    expect(seen?.path).toBeUndefined()
    expect(seen?.body).toBeUndefined()
  })

  test('returns what the write returns and leaves no context behind', async () => {
    const result = await runAsServerWrite({}, async () => ({ id: 'user-1' }))
    expect(result).toEqual({ id: 'user-1' })
    expect(tryGetCurrentAuthEndpointContext()).toBeUndefined()
  })

  test('a failing write rejects with its own error', async () => {
    const failure = new Error('write refused')
    await expect(
      runAsServerWrite({}, async () => {
        throw failure
      })
    ).rejects.toBe(failure)
  })
})
