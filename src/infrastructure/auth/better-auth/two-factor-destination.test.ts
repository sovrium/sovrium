/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { destinationIdentifier } from './two-factor-attempt-keys'
import { attemptIdFromSetCookie } from './two-factor-destination'

const NAME = 'better-auth.two_factor'
const SIGNATURE = 'A'.repeat(43) + '='

describe('attemptIdFromSetCookie', () => {
  test('reads the attempt identifier from the signed cookie the plugin set', () => {
    const value = encodeURIComponent(`2fa-abc123.${SIGNATURE}`)
    const lines = [
      'better-auth.session_token=; Max-Age=0; Path=/',
      `${NAME}=${value}; Max-Age=600; Path=/; HttpOnly; SameSite=Lax`,
    ]
    expect(attemptIdFromSetCookie(lines, NAME)).toBe('2fa-abc123')
  })

  test('answers undefined when the response started no attempt', () => {
    expect(attemptIdFromSetCookie(['better-auth.session_token=x; Path=/'], NAME)).toBeUndefined()
  })

  test('ignores a cookie whose name merely ends with the two-factor one', () => {
    const value = encodeURIComponent(`2fa-abc123.${SIGNATURE}`)
    expect(attemptIdFromSetCookie([`x${NAME}=${value}`], NAME)).toBeUndefined()
  })

  test('refuses a value that names no attempt', () => {
    expect(attemptIdFromSetCookie([`${NAME}=unsigned`], NAME)).toBeUndefined()
    expect(attemptIdFromSetCookie([`${NAME}=trust-1.${SIGNATURE}`], NAME)).toBeUndefined()
  })
})

describe('destinationIdentifier', () => {
  test('names the row beside the attempt', () => {
    expect(destinationIdentifier('2fa-abc')).toBe('2fa-destination-2fa-abc')
  })
})
