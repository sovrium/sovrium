/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ApiKeyConnectionSchema,
  BasicConnectionSchema,
  BearerConnectionSchema,
  ConnectionSchema,
  ConnectionsSchema,
  OAuth2ConnectionSchema,
  TokenExchangeConnectionSchema,
} from '.'

describe('OAuth2ConnectionSchema', () => {
  test('should accept valid oauth2 connection', () => {
    const input = {
      name: 'google-oauth',
      type: 'oauth2',
      props: {
        clientId: '$env.GOOGLE_CLIENT_ID',
        clientSecret: '$env.GOOGLE_CLIENT_SECRET',
        scopes: ['email', 'profile'],
      },
    }
    const result = Schema.decodeUnknownSync(OAuth2ConnectionSchema)(input)
    expect(result.name).toBe('google-oauth')
    expect(result.type).toBe('oauth2')
  })

  test('should accept oauth2 with all optional fields', () => {
    const input = {
      name: 'custom-provider',
      type: 'oauth2',
      label: 'Custom OAuth',
      description: 'Custom OAuth2 provider',
      props: {
        provider: 'custom',
        clientId: '$env.CLIENT_ID',
        clientSecret: '$env.CLIENT_SECRET',
        authorizationUrl: 'https://auth.example.com/authorize',
        tokenUrl: 'https://auth.example.com/token',
        scopes: ['read', 'write'],
        redirectUri: 'https://myapp.example/callback',
      },
    }
    const result = Schema.decodeUnknownSync(OAuth2ConnectionSchema)(input)
    expect(result.props.provider).toBe('custom')
  })

  test('should reject missing clientId', () => {
    const input = {
      name: 'bad',
      type: 'oauth2',
      props: { clientSecret: 'secret' },
    }
    expect(() => Schema.decodeUnknownSync(OAuth2ConnectionSchema)(input)).toThrow()
  })
})

describe('ApiKeyConnectionSchema', () => {
  test('should accept valid apiKey connection', () => {
    const input = {
      name: 'openai',
      type: 'apiKey',
      props: { key: '$env.OPENAI_API_KEY' },
    }
    const result = Schema.decodeUnknownSync(ApiKeyConnectionSchema)(input)
    expect(result.name).toBe('openai')
  })

  test('should accept with header and prefix', () => {
    const input = {
      name: 'my-api',
      type: 'apiKey',
      props: { key: '$env.API_KEY', header: 'Authorization', prefix: 'Bearer' },
    }
    const result = Schema.decodeUnknownSync(ApiKeyConnectionSchema)(input)
    expect(result.props.header).toBe('Authorization')
  })
})

describe('BasicConnectionSchema', () => {
  test('should accept valid basic connection', () => {
    const input = {
      name: 'my-service',
      type: 'basic',
      props: { username: '$env.USER', password: '$env.PASS' },
    }
    const result = Schema.decodeUnknownSync(BasicConnectionSchema)(input)
    expect(result.type).toBe('basic')
  })

  test('names the messaging API an engine feature sends through, from a closed list', () => {
    const input = {
      name: 'twilio-main',
      type: 'basic',
      provider: 'twilio',
      props: { username: '$env.TWILIO_ACCOUNT_SID', password: '$env.TWILIO_AUTH_TOKEN' },
    }
    expect(Schema.decodeUnknownSync(BasicConnectionSchema)(input).provider).toBe('twilio')
    expect(() =>
      Schema.decodeUnknownSync(BasicConnectionSchema)({ ...input, provider: 'carrier-pigeon' })
    ).toThrow()
  })
})

describe('BearerConnectionSchema', () => {
  test('should accept valid bearer connection', () => {
    const input = {
      name: 'github-token',
      type: 'bearer',
      props: { token: '$env.GITHUB_TOKEN' },
    }
    const result = Schema.decodeUnknownSync(BearerConnectionSchema)(input)
    expect(result.type).toBe('bearer')
  })
})

describe('ConnectionsSchema', () => {
  test('should accept array of mixed connection types', () => {
    const input = [
      { name: 'openai', type: 'apiKey', props: { key: '$env.KEY' } },
      { name: 'github', type: 'bearer', props: { token: '$env.TOKEN' } },
    ]
    const result = Schema.decodeUnknownSync(ConnectionsSchema)(input)
    expect(result).toHaveLength(2)
  })

  test('should reject duplicate connection names', () => {
    const input = [
      { name: 'openai', type: 'apiKey', props: { key: 'a' } },
      { name: 'openai', type: 'bearer', props: { token: 'b' } },
    ]
    expect(() => Schema.decodeUnknownSync(ConnectionsSchema)(input)).toThrow()
  })

  test('should reject invalid connection name format', () => {
    const input = [{ name: 'INVALID', type: 'apiKey', props: { key: 'k' } }]
    expect(() => Schema.decodeUnknownSync(ConnectionsSchema)(input)).toThrow()
  })
})

describe('TokenExchangeConnectionSchema', () => {
  const spendesk = {
    name: 'spendesk',
    type: 'tokenExchange',
    props: {
      tokenUrl: 'https://public-api.spendesk.com/v1/auth/token',
      body: {
        client_id: '$env.SPENDESK_CLIENT_ID',
        client_secret: '$env.SPENDESK_CLIENT_SECRET',
      },
    },
  }

  test('accepts a credential exchanged at a token endpoint, with every default', () => {
    const connection = Schema.decodeUnknownSync(ConnectionSchema)(spendesk)
    expect(connection.type).toBe('tokenExchange')
  })

  test('accepts a nested token path, a form body and a custom header', () => {
    const connection = Schema.decodeUnknownSync(TokenExchangeConnectionSchema)({
      ...spendesk,
      props: {
        ...spendesk.props,
        bodyType: 'form',
        tokenPath: 'data.token',
        expiresInPath: 'data.ttl',
        header: 'X-Auth-Token',
        prefix: '',
      },
    })
    expect(connection.props.tokenPath).toBe('data.token')
  })

  test('rejects a connection without a body, and a token path that is not a dot path', () => {
    expect(() =>
      Schema.decodeUnknownSync(TokenExchangeConnectionSchema)({
        ...spendesk,
        props: { tokenUrl: spendesk.props.tokenUrl },
      })
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(TokenExchangeConnectionSchema)({
        ...spendesk,
        props: { ...spendesk.props, tokenPath: 'data[0].token' },
      })
    ).toThrow()
  })
})
