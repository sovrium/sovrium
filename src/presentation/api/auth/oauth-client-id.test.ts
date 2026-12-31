/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  clientIdOfBasic,
  clientIdOfBody,
  metadataDocumentOriginOf,
  oauthClientIdOf,
} from './oauth-client-id'

const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'

const parts = (overrides: Partial<Parameters<typeof oauthClientIdOf>[0]> = {}) => ({
  url: 'https://app.example/api/auth/oauth2/token',
  contentType: undefined,
  body: '',
  authorization: undefined,
  ...overrides,
})

describe('oauthClientIdOf', () => {
  test('reads the query string', () => {
    const url = `https://app.example/api/auth/oauth2/authorize?client_id=${encodeURIComponent(CLAUDE)}&response_type=code`
    expect(oauthClientIdOf(parts({ url }))).toBe(CLAUDE)
  })

  test('reads a form body', () => {
    const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: CLAUDE }).toString()
    expect(oauthClientIdOf(parts({ contentType: 'application/x-www-form-urlencoded', body }))).toBe(
      CLAUDE
    )
  })

  test('reads a JSON body', () => {
    const body = JSON.stringify({ client_id: CLAUDE, token: 'abc' })
    expect(oauthClientIdOf(parts({ contentType: 'application/json; charset=utf-8', body }))).toBe(
      CLAUDE
    )
  })

  test('reads the client id inside the oauth_query a consent request carries back', () => {
    const oauthQuery = new URLSearchParams({ client_id: CLAUDE, scope: 'openid' }).toString()
    const body = JSON.stringify({ accept: true, oauth_query: oauthQuery })
    expect(oauthClientIdOf(parts({ contentType: 'application/json', body }))).toBe(CLAUDE)
  })

  test('reads HTTP Basic credentials, form-decoding the user part', () => {
    const authorization = `Basic ${btoa(`${encodeURIComponent(CLAUDE)}:secret`)}`
    expect(oauthClientIdOf(parts({ authorization }))).toBe(CLAUDE)
  })

  test('prefers the query over the body, and the body over Basic credentials', () => {
    const body = new URLSearchParams({ client_id: 'from-body' }).toString()
    const authorization = `Basic ${btoa('from-basic:secret')}`
    const form = 'application/x-www-form-urlencoded'
    expect(
      oauthClientIdOf(
        parts({ url: 'https://a.example/x?client_id=from-query', contentType: form, body })
      )
    ).toBe('from-query')
    expect(oauthClientIdOf(parts({ contentType: form, body, authorization }))).toBe('from-body')
  })

  test('names nothing when no part does', () => {
    expect(oauthClientIdOf(parts())).toBeUndefined()
  })
})

describe('clientIdOfBody', () => {
  test('ignores a body of another type, malformed JSON and a non-string id', () => {
    expect(clientIdOfBody('text/plain', `client_id=${CLAUDE}`)).toBeUndefined()
    expect(clientIdOfBody('application/json', '{not json')).toBeUndefined()
    expect(clientIdOfBody('application/json', '{"client_id":42}')).toBeUndefined()
  })
})

describe('clientIdOfBasic', () => {
  test('ignores another scheme, bad base64 and credentials with no user', () => {
    expect(clientIdOfBasic('Bearer abc')).toBeUndefined()
    expect(clientIdOfBasic('Basic !!!')).toBeUndefined()
    expect(clientIdOfBasic(`Basic ${btoa(':secret')}`)).toBeUndefined()
    expect(clientIdOfBasic(undefined)).toBeUndefined()
  })
})

describe('metadataDocumentOriginOf', () => {
  test('answers the origin of an https client id, and nothing for any other', () => {
    expect(metadataDocumentOriginOf(CLAUDE)).toBe('https://claude.ai')
    expect(metadataDocumentOriginOf('http://claude.ai/client')).toBeUndefined()
    expect(metadataDocumentOriginOf('a1b2c3opaque')).toBeUndefined()
    expect(metadataDocumentOriginOf(undefined)).toBeUndefined()
  })
})
