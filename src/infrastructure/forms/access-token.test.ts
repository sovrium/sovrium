/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hashAccessToken, issueAccessToken } from './access-token'

describe('issueAccessToken', () => {
  test('issues a url-safe token of at least 32 characters, stored only as its digest', () => {
    const { token, hash } = issueAccessToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{32,}$/)
    expect(hash).toBe(hashAccessToken(token))
    expect(hash).not.toContain(token)
  })

  test('never issues the same token twice', () => {
    expect(issueAccessToken().token).not.toBe(issueAccessToken().token)
  })
})
