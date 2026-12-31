/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isMetadataDocumentClientId,
  metadataDocumentHost,
  oauthFailureReasonOf,
} from './oauth-failure-service'

const DOCUMENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata'

describe('oauthFailureReasonOf', () => {
  test('an unknown registered client is not recognised', () => {
    expect(oauthFailureReasonOf({ error: 'invalid_client', mcpOn: true })).toBe('unknown-client')
    expect(oauthFailureReasonOf({ error: 'client_disabled', clientId: 'abc', mcpOn: true })).toBe(
      'unknown-client'
    )
  })

  test('a client named by its document is unreadable with MCP on, refused with MCP off', () => {
    expect(oauthFailureReasonOf({ error: 'invalid_client', clientId: DOCUMENT, mcpOn: true })).toBe(
      'metadata-unreadable'
    )
    expect(
      oauthFailureReasonOf({ error: 'invalid_client', clientId: DOCUMENT, mcpOn: false })
    ).toBe('mcp-off')
  })

  test('an unregistered redirect address stops the connection', () => {
    expect(oauthFailureReasonOf({ error: 'invalid_redirect', mcpOn: true })).toBe('bad-redirect')
  })

  test('a sign-in the library could not finish reads as one sign-in failure, whatever its code', () => {
    const codes = ['access_denied', 'state_mismatch', 'account_not_linked', 'signup_disabled']
    expect(codes.map((error) => oauthFailureReasonOf({ error, mcpOn: true }))).toEqual(
      codes.map(() => 'sign-in')
    )
  })

  test('any other code, or none, reads as unknown', () => {
    expect(oauthFailureReasonOf({ error: 'made_up_code', mcpOn: true })).toBe('unknown')
    expect(oauthFailureReasonOf({ error: undefined, mcpOn: true })).toBe('unknown')
  })
})

describe('metadataDocumentHost', () => {
  test('names the host of an https client id only', () => {
    expect(isMetadataDocumentClientId(DOCUMENT)).toBe(true)
    expect(metadataDocumentHost(DOCUMENT)).toBe('claude.ai')
    expect(metadataDocumentHost('http://claude.ai/x')).toBeUndefined()
    expect(metadataDocumentHost('abc')).toBeUndefined()
    expect(metadataDocumentHost(undefined)).toBeUndefined()
  })
})
