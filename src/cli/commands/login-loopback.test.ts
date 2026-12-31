/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { approvalLink, requestReference } from './login-loopback'

describe('approvalLink', () => {
  const origin = new URL('https://cloud.example.com')

  test("keeps the cloud's path and code on the address the CLI reached", () => {
    expect(approvalLink(origin, 'http://localhost:0/device?user_code=WDJBMJHT')).toBe(
      'https://cloud.example.com/device?user_code=WDJBMJHT'
    )
  })

  test('never sends the person to another site', () => {
    expect(approvalLink(origin, 'https://elsewhere.example.net/device?user_code=AB12')).toBe(
      'https://cloud.example.com/device?user_code=AB12'
    )
  })

  test('accepts a relative verification URI', () => {
    expect(approvalLink(origin, '/device')).toBe('https://cloud.example.com/device')
  })
})

describe('requestReference', () => {
  test('prints the code in two halves, so it reads as a reference, not a code to confirm', () => {
    expect(requestReference('WDJBMJHT')).toBe('(request WDJB-MJHT)')
  })

  test('splits a code of another length at its middle', () => {
    expect(requestReference('ABCDEF')).toBe('(request ABC-DEF)')
  })
})
