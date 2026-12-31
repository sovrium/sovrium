/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { applyNotificationPreferenceGuard } from './notification-preference-guard'

/** A `/update-user` hook context presenting an API key. */
const keyed = (path: string, body: unknown) => ({
  path,
  body,
  headers: new Headers({ 'x-api-key': 'sk_test' }),
})

describe('applyNotificationPreferenceGuard', () => {
  test('an API key writing a preference is refused 400, whoever owns it', async () => {
    const refused = await applyNotificationPreferenceGuard(
      keyed('/update-user', { notifyWeeklyDigest: false }) as never,
      {}
    ).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(APIError)
    expect((refused as APIError).statusCode).toBe(400)
  })

  test('an API key writing no preference is left to the endpoint', async () => {
    await expect(
      applyNotificationPreferenceGuard(keyed('/update-user', { name: 'Dana' }) as never, {})
    ).resolves.toBeUndefined()
  })

  test('other paths are untouched', async () => {
    await expect(
      applyNotificationPreferenceGuard(
        keyed('/change-email', { notifyWeeklyDigest: false }) as never,
        {}
      )
    ).resolves.toBeUndefined()
  })
})
