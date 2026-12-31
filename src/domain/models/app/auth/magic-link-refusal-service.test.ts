/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isRefusedLinkQuery, WAY_BACK_PARAMS } from './magic-link-refusal-service'

describe('isRefusedLinkQuery', () => {
  test('reads only the code a refused link carries', () => {
    expect(isRefusedLinkQuery({ error: 'INVALID_TOKEN' })).toBe(true)
    expect(isRefusedLinkQuery({ error: 'invalid_token' })).toBe(false)
    expect(isRefusedLinkQuery({ error: 'SOMETHING_ELSE' })).toBe(false)
    expect(isRefusedLinkQuery({ error: '<img src=x onerror=alert(1)>' })).toBe(false)
    expect(isRefusedLinkQuery({})).toBe(false)
    expect(isRefusedLinkQuery(undefined)).toBe(false)
  })
})

describe('WAY_BACK_PARAMS', () => {
  test('names the ways back a sign-in page reads', () => {
    expect([...WAY_BACK_PARAMS].sort()).toEqual(['callbackURL', 'next', 'redirect'])
  })
})
