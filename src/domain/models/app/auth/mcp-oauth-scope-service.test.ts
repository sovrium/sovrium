/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ACCEPTED_OAUTH_SCOPES,
  ADVERTISED_OAUTH_SCOPES,
  MCP_CONSOLE_SCOPE,
  scopesOfClaim,
} from './mcp-oauth-scope-service'

describe('OAuth scopes', () => {
  test('the server accepts console but never advertises it', () => {
    expect(ACCEPTED_OAUTH_SCOPES).toContain(MCP_CONSOLE_SCOPE)
    expect(ADVERTISED_OAUTH_SCOPES).not.toContain(MCP_CONSOLE_SCOPE)
  })

  test('every advertised scope is accepted', () => {
    expect(ADVERTISED_OAUTH_SCOPES.every((scope) => ACCEPTED_OAUTH_SCOPES.includes(scope))).toBe(
      true
    )
  })
})

describe('scopesOfClaim', () => {
  test('splits a space-separated claim', () => {
    expect(scopesOfClaim('openid  console')).toEqual(['openid', 'console'])
  })

  test('answers no scope for a missing or non-string claim', () => {
    expect(scopesOfClaim(undefined)).toEqual([])
    expect(scopesOfClaim(['console'])).toEqual([])
  })
})
