/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { denySignature, denyUnknownBucket, denyWrite } from './write-gate'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

const OPEN = { name: 'harbour' } as unknown as App
const WITH_ACCOUNTS = {
  name: 'harbour',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as unknown as App
const SIGNED_IN = { userId: 'amel' } as unknown as UserSession

const answered = async (answer: (c: Context) => Response) => {
  const response = await new Hono().get('/', answer).request('/')
  return { status: response.status, body: await response.json() }
}

describe('a bucket the app does not have', () => {
  test('answers a signed-out caller as a bucket that exists does', async () => {
    expect(await answered((c) => denyUnknownBucket(c, WITH_ACCOUNTS, undefined))).toEqual(
      await answered((c) => denyWrite(c, undefined))
    )
    const signature = await answered((c) =>
      denyUnknownBucket(c, WITH_ACCOUNTS, undefined, denySignature)
    )
    expect(signature).toEqual(await answered(denySignature))
    expect(signature.status).toBe(401)
  })

  test('is said not to exist to a signed-in caller, and where nobody can sign in', async () => {
    expect((await answered((c) => denyUnknownBucket(c, WITH_ACCOUNTS, SIGNED_IN))).status).toBe(404)
    expect((await answered((c) => denyUnknownBucket(c, OPEN, undefined))).status).toBe(404)
  })

  test('answers a signed-in caller as a bucket she may not use does, body for body', async () => {
    expect(await answered((c) => denyUnknownBucket(c, WITH_ACCOUNTS, SIGNED_IN))).toEqual(
      await answered((c) => denyWrite(c, SIGNED_IN))
    )
  })
})
