/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { OAuth2PropsSchema, ApiKeyPropsSchema, BasicPropsSchema, BearerPropsSchema } from './props'

describe('OAuth2PropsSchema', () => {
  test('should accept valid OAuth2 props', () => {
    const result = Schema.decodeSync(OAuth2PropsSchema)({
      clientId: '$env.GOOGLE_CLIENT_ID',
      clientSecret: '$env.GOOGLE_CLIENT_SECRET',
    })
    expect(result.clientId).toBe('$env.GOOGLE_CLIENT_ID')
  })

  test('should reject missing clientId', () => {
    expect(() =>
      Schema.decodeUnknownSync(OAuth2PropsSchema)({
        clientSecret: 'secret',
      })
    ).toThrow()
  })
})

describe('ApiKeyPropsSchema', () => {
  test('should accept valid API key props', () => {
    const result = Schema.decodeSync(ApiKeyPropsSchema)({
      key: '$env.API_KEY',
    })
    expect(result.key).toBe('$env.API_KEY')
  })

  test('should reject missing key', () => {
    expect(() => Schema.decodeUnknownSync(ApiKeyPropsSchema)({})).toThrow()
  })

  test('should accept a key sent in the query string, under a plain parameter name', () => {
    const result = Schema.decodeSync(ApiKeyPropsSchema)({
      key: '$env.GIPHY_API_KEY',
      query: 'api_key',
    })
    expect(result.query).toBe('api_key')
    expect(() =>
      Schema.decodeSync(ApiKeyPropsSchema)({
        key: '$env.GIPHY_API_KEY',
        query: 'api key&x=1',
      })
    ).toThrow()
  })
})

describe('BasicPropsSchema', () => {
  test('should accept valid basic auth props', () => {
    const result = Schema.decodeSync(BasicPropsSchema)({
      username: 'admin',
      password: '$env.PASSWORD',
    })
    expect(result.username).toBe('admin')
  })
})

describe('BearerPropsSchema', () => {
  test('should accept valid bearer token props', () => {
    const result = Schema.decodeSync(BearerPropsSchema)({
      token: '$env.BEARER_TOKEN',
    })
    expect(result.token).toBe('$env.BEARER_TOKEN')
  })
})

describe('OAuth2PropsSchema longLivedToken', () => {
  const metaProps = {
    clientId: '$env.META_APP_ID',
    clientSecret: '$env.META_APP_SECRET',
    authorizationUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
  }

  test('accepts the Meta exchange with its default renewal window', () => {
    const props = Schema.decodeSync(OAuth2PropsSchema)({
      ...metaProps,
      longLivedToken: { style: 'meta' },
    })
    expect(props.longLivedToken?.style).toBe('meta')
    expect(props.longLivedToken?.renewWithinDays).toBeUndefined()
  })

  test('accepts a renewal window inside the token lifetime', () => {
    const props = Schema.decodeSync(OAuth2PropsSchema)({
      ...metaProps,
      longLivedToken: { style: 'meta', renewWithinDays: 15 },
    })
    expect(props.longLivedToken?.renewWithinDays).toBe(15)
  })

  test('rejects a window as long as the token itself, or an unknown style', () => {
    expect(() =>
      Schema.decodeSync(OAuth2PropsSchema)({
        ...metaProps,
        longLivedToken: { style: 'meta', renewWithinDays: 60 },
      })
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(OAuth2PropsSchema)({
        ...metaProps,
        longLivedToken: { style: 'linkedin' },
      })
    ).toThrow()
  })
})
