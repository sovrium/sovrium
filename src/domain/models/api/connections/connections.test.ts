/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  connectionCallerStatusSchema,
  connectionCredentialRequestBodySchema,
  connectionCredentialRequestResponseSchema,
  connectionStatusResponseSchema,
  connectionUserEntrySchema,
  connectionUserStatusSchema,
  connectionUsersResponseSchema,
  gifMediaParamsSchema,
  gifSearchQuerySchema,
  gifSearchResponseSchema,
} from './connections'

describe('Connection API Schemas', () => {
  describe('connectionUserStatusSchema', () => {
    test('accepts the three documented statuses', () => {
      expect(decodeOrThrow(connectionUserStatusSchema)('connected')).toBe('connected')
      expect(decodeOrThrow(connectionUserStatusSchema)('disconnected')).toBe('disconnected')
      expect(decodeOrThrow(connectionUserStatusSchema)('expired')).toBe('expired')
    })

    test('rejects unknown statuses', () => {
      expect(() => decodeOrThrow(connectionUserStatusSchema)('pending')).toThrow()
      expect(() => decodeOrThrow(connectionUserStatusSchema)('authorized')).toThrow()
    })
  })

  describe('connectionUserEntrySchema', () => {
    test('accepts a connected entry with ISO 8601 expiresAt', () => {
      const input = {
        userId: 'user-123',
        status: 'connected',
        expiresAt: '2026-12-31T23:59:59.000Z',
      }
      const result = decodeOrThrow(connectionUserEntrySchema)(input)
      expect(result.userId).toBe('user-123')
      expect(result.status).toBe('connected')
      expect(result.expiresAt).toBe('2026-12-31T23:59:59.000Z')
    })

    test('accepts a connected entry with null expiresAt (long-lived token)', () => {
      const input = {
        userId: 'user-456',
        status: 'connected',
        expiresAt: null,
      }
      const result = decodeOrThrow(connectionUserEntrySchema)(input)
      expect(result.expiresAt).toBeNull()
    })

    // SECURITY INVARIANT:
    // strict() means any extra key — especially a token field — fails parse.
    // This is the boundary check: if a future route refactor accidentally
    // forwards a token field, validation will catch it before it ships.
    test('REJECTS accessToken (security invariant: tokens MUST NOT appear)', () => {
      const input = {
        userId: 'user-123',
        status: 'connected',
        expiresAt: '2026-12-31T23:59:59.000Z',
        accessToken: 'eyJhbGciOiJIUzI1NiIs...', // ← MUST be rejected
      }
      expect(() => decodeOrThrow(connectionUserEntrySchema)(input)).toThrow()
    })

    test('REJECTS refreshToken', () => {
      const input = {
        userId: 'user-123',
        status: 'connected',
        expiresAt: '2026-12-31T23:59:59.000Z',
        refreshToken: 'rt_xxxxxxxxxxxx',
      }
      expect(() => decodeOrThrow(connectionUserEntrySchema)(input)).toThrow()
    })

    test('REJECTS snake_case access_token (defense against case-mismatch)', () => {
      const input = {
        userId: 'user-123',
        status: 'connected',
        expiresAt: '2026-12-31T23:59:59.000Z',
        access_token: 'eyJhbGciOiJIUzI1NiIs...',
      }
      expect(() => decodeOrThrow(connectionUserEntrySchema)(input)).toThrow()
    })

    test('rejects missing userId', () => {
      const input = {
        status: 'connected',
        expiresAt: '2026-12-31T23:59:59.000Z',
      }
      expect(() => decodeOrThrow(connectionUserEntrySchema)(input)).toThrow()
    })
  })

  describe('connectionUsersResponseSchema', () => {
    test('accepts an empty users array (no authorized members yet)', () => {
      const input = { users: [] }
      const result = decodeOrThrow(connectionUsersResponseSchema)(input)
      expect(result.users).toEqual([])
    })

    test('accepts a populated users array with mixed statuses', () => {
      const input = {
        users: [
          {
            userId: 'alice',
            status: 'connected',
            expiresAt: '2026-12-31T23:59:59.000Z',
          },
          {
            userId: 'bob',
            status: 'expired',
            expiresAt: '2025-01-01T00:00:00.000Z',
          },
          {
            userId: 'carol',
            status: 'disconnected',
            expiresAt: null,
          },
        ],
      }
      const result = decodeOrThrow(connectionUsersResponseSchema)(input)
      expect(result.users).toHaveLength(3)
    })

    // Top-level strict(): no extra keys at the response root either.
    test('REJECTS extra response-root keys (e.g. leaked tokens object)', () => {
      const input = {
        users: [],
        tokens: { 'user-123': 'eyJ...' },
      }
      expect(() => decodeOrThrow(connectionUsersResponseSchema)(input)).toThrow()
    })
  })
})

describe('connectionCallerStatusSchema', () => {
  test('accepts the four states a caller can be in', () => {
    for (const status of ['connected', 'expired', 'reconnect-needed', 'disconnected'] as const) {
      expect(decodeOrThrow(connectionCallerStatusSchema)(status)).toBe(status)
    }
  })

  test('rejects the admin health labels', () => {
    expect(() => decodeOrThrow(connectionCallerStatusSchema)('expiring-soon')).toThrow()
  })
})

describe('connectionStatusResponseSchema', () => {
  test('accepts a LinkedIn connection that needs reconnecting', () => {
    const response = decodeOrThrow(connectionStatusResponseSchema)({
      name: 'linkedin',
      type: 'oauth2',
      status: 'reconnect-needed',
      connected: true,
      expiresAt: '2026-11-22T09:00:00.000Z',
    })
    expect(response.status).toBe('reconnect-needed')
  })

  test('rejects a response carrying token material', () => {
    expect(() =>
      decodeOrThrow(connectionStatusResponseSchema)({
        name: 'linkedin',
        type: 'oauth2',
        status: 'connected',
        connected: true,
        expiresAt: null,
        accessToken: 'AQX-linkedin-token',
      })
    ).toThrow()
  })
})

const result = {
  id: 'xT9IgG50Fb7Mi0prBC',
  title: 'Applause Bravo GIF',
  url: '/api/connections/giphy/gifs/xT9IgG50Fb7Mi0prBC',
  previewUrl: '/api/connections/giphy/gifs/xT9IgG50Fb7Mi0prBC/preview',
  width: 480,
  height: 270,
}

const strict = { onExcessProperty: 'error' } as const

describe('gifSearchQuerySchema', () => {
  test('takes one to a hundred characters', () => {
    expect(Schema.decodeSync(gifSearchQuerySchema)({ q: 'bravo' }).q).toBe('bravo')
    expect(() => Schema.decodeSync(gifSearchQuerySchema)({ q: '' })).toThrow()
    expect(() => Schema.decodeSync(gifSearchQuerySchema)({ q: 'x'.repeat(101) })).toThrow()
  })
})

describe('gifSearchResponseSchema', () => {
  test('decodes the results in one shape', () => {
    expect(Schema.decodeSync(gifSearchResponseSchema)({ results: [result] }).results[0]?.url).toBe(
      result.url
    )
  })

  test("refuses a provider field passed through, the operator's key above all", () => {
    expect(() =>
      Schema.decodeUnknownSync(gifSearchResponseSchema)(
        { results: [{ ...result, api_key: 'giphy-live-key' }] },
        strict
      )
    ).toThrow()
  })

  test("refuses a provider's media address: a result names only the app's own routes", () => {
    for (const url of [
      'https://media.giphy.com/media/xT9IgG50Fb7Mi0prBC/giphy.gif',
      '//media.giphy.com/x.gif',
      '/api/connections/giphy/gifs/xT9IgG50Fb7Mi0prBC/preview',
      '/api/connections/giphy/gifs/../../admin',
    ]) {
      expect(() =>
        Schema.decodeSync(gifSearchResponseSchema)({ results: [{ ...result, url }] })
      ).toThrow()
    }
    expect(() =>
      Schema.decodeSync(gifSearchResponseSchema)({
        results: [{ ...result, previewUrl: 'https://media.giphy.com/media/x/200w.gif' }],
      })
    ).toThrow()
    expect(() =>
      Schema.decodeSync(gifSearchResponseSchema)({
        results: [{ ...result, previewUrl: result.url }],
      })
    ).toThrow()
  })

  test('refuses an id outside the id alphabet and more than 24 results', () => {
    expect(() =>
      Schema.decodeSync(gifSearchResponseSchema)({ results: [{ ...result, id: 'a/b' }] })
    ).toThrow()
    expect(() =>
      Schema.decodeSync(gifSearchResponseSchema)({ results: Array(25).fill(result) })
    ).toThrow()
  })
})

describe('gifMediaParamsSchema', () => {
  test('takes a provider id and refuses anything that could leave the route', () => {
    expect(
      Schema.decodeSync(gifMediaParamsSchema)({ name: 'giphy', id: 'xT9IgG50Fb7Mi0prBC' }).id
    ).toBe('xT9IgG50Fb7Mi0prBC')
    for (const id of ['', '..', 'a/b', 'https:', 'x'.repeat(65)]) {
      expect(() => Schema.decodeSync(gifMediaParamsSchema)({ name: 'giphy', id })).toThrow()
    }
  })
})

const credentialRequestBody = Schema.decodeUnknownResult(connectionCredentialRequestBodySchema)

describe('connectionCredentialRequestBodySchema', () => {
  test.each([{}, { expiresIn: '1h' }, { expiresIn: '72h' }, { expiresIn: '7d' }])(
    'accepts a lifetime from one hour to seven days: %j',
    (value) => {
      expect(credentialRequestBody(value)._tag).toBe('Success')
    }
  )

  test.each(['0h', '8d', '30m', '1w', 'tomorrow', '1000h'])('refuses the lifetime %p', (value) => {
    expect(credentialRequestBody({ expiresIn: value })._tag).toBe('Failure')
  })
})

describe('connectionCredentialRequestResponseSchema', () => {
  test('describes the link answered once to the admin', () => {
    const decoded = Schema.decodeSync(connectionCredentialRequestResponseSchema)({
      id: 'creq_01',
      connection: 'company-drive',
      url: 'https://app.example/api/connections/company-drive/authorize?request=abc',
      expiresAt: '2026-11-14T09:00:00.000Z',
      replacesConnected: false,
    })
    expect(decoded.connection).toBe('company-drive')
  })
})
