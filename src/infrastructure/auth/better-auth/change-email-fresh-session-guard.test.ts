/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { refuseStaleSession } from './change-email-fresh-session-guard'

const DAY_SECONDS = 86_400
const ctxWith = (freshAge: number) => ({ context: { sessionConfig: { freshAge } } })
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000)

/** The code a refusal carries, or `undefined` when nothing was refused. */
const refusalOf = (freshAge: number, createdAt: Date): string | undefined => {
  try {
    refuseStaleSession(ctxWith(freshAge), createdAt)
    return undefined
  } catch (error) {
    return (error as { readonly body?: { readonly code?: string } }).body?.code
  }
}

describe('a recent sign-in, asked before adding a number or changing an address', () => {
  test('a session opened within the window passes', () => {
    expect(refusalOf(DAY_SECONDS, hoursAgo(1))).toBeUndefined()
  })

  test('a session opened before the window is refused SESSION_NOT_FRESH', () => {
    expect(refusalOf(DAY_SECONDS, hoursAgo(48))).toBe('SESSION_NOT_FRESH')
  })

  test('a window of 0 turns the check off', () => {
    expect(refusalOf(0, hoursAgo(48))).toBeUndefined()
  })
})
