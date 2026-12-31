/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Cause } from 'effect'
import { DESKTOP_SESSION_MAX_AGE_MS } from '@/domain/models/api/config/desktop-session'
import { capDesktopSessionRefresh, DesktopSessionError, failureTag } from './desktop-session-issuer'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

const requestFor = (signInMethod: string | null) => ({
  context: { session: { session: { signInMethod } } },
})

describe('capDesktopSessionRefresh', () => {
  test('holds a desktop session the library extends by a week to 12 hours from now', async () => {
    const before = Date.now()
    const result = await capDesktopSessionRefresh(
      { expiresAt: new Date(before + WEEK_MS), updatedAt: new Date(before) },
      requestFor('desktop')
    )
    const capped = result?.data['expiresAt'] as Date
    expect(capped.getTime()).toBeLessThanOrEqual(Date.now() + DESKTOP_SESSION_MAX_AGE_MS)
    expect(capped.getTime()).toBeGreaterThan(before + DESKTOP_SESSION_MAX_AGE_MS - 1000)
    expect(result?.data['updatedAt']).toBeInstanceOf(Date)
  })

  test('leaves any other session as the library extends it', async () => {
    const data = { expiresAt: new Date(Date.now() + WEEK_MS) }
    expect(await capDesktopSessionRefresh(data, requestFor(null))).toBeUndefined()
    expect(await capDesktopSessionRefresh(data, requestFor('passkey'))).toBeUndefined()
    expect(await capDesktopSessionRefresh(data, null)).toBeUndefined()
  })

  test('never lengthens an expiry already within 12 hours', async () => {
    const data = { expiresAt: new Date(Date.now() + 60_000) }
    expect(await capDesktopSessionRefresh(data, requestFor('desktop'))).toBeUndefined()
  })

  test('leaves an update that sets no expiry alone', async () => {
    expect(
      await capDesktopSessionRefresh({ updatedAt: new Date() }, requestFor('desktop'))
    ).toBeUndefined()
  })
})

describe('failureTag', () => {
  test('names the failure by its tag and never quotes its cause', () => {
    const cause = Cause.fail(
      new DesktopSessionError({ cause: new Error('insert failed: token=secret-token-value') })
    )
    expect(failureTag(cause)).toBe('DesktopSessionError')
    expect(failureTag(cause)).not.toContain('secret-token-value')
  })

  test('a defect with no tag is named generically', () => {
    expect(failureTag(Cause.die(new Error('token=secret-token-value')))).toBe(
      'an unexpected failure'
    )
  })
})
