/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  CONNECTION_EXPIRING_SOON_WINDOW_MS,
  connectionStatusSchema,
  connectionRowActionSchema,
  connectionRenewalSchema,
  connectionListItemSchema,
  connectionsListResponseSchema,
  connectionUserTokenSchema,
  connectionDetailResponseSchema,
  connectionAuthorizeResponseSchema,
} from './connections'

const validListItem = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  name: 'google-drive',
  provider: 'google',
  label: 'google-drive · google',
  type: 'oauth2',
  tokenCount: 3,
  expiresAt: '2026-03-20T09:42:00.000Z',
  status: 'active' as const,
  rowAction: 'disconnect' as const,
  renewal: 'automatic' as const,
  createdAt: '2026-03-01T09:30:00.000Z',
  usedBy: [{ kind: 'automation', name: 'sync-invoices', label: 'Sync invoices' }],
  lastUsedAt: '2026-10-20T08:00:00.000Z',
  lastError: null,
}

const validUserToken = {
  userId: 'user-abc',
  expiresAt: '2026-03-20T09:42:00.000Z',
  status: 'active' as const,
}

describe('CONNECTION_EXPIRING_SOON_WINDOW_MS', () => {
  test('is exactly 7 days in milliseconds', () => {
    expect(CONNECTION_EXPIRING_SOON_WINDOW_MS).toBe(7 * 24 * 60 * 60 * 1000)
  })
})

describe('connectionRenewalSchema', () => {
  test('accepts the three documented renewals', () => {
    for (const renewal of ['automatic', 'manual', 'none'] as const) {
      expect(decodeOrThrow(connectionRenewalSchema)(renewal)).toBe(renewal)
    }
  })
})

describe('connectionStatusSchema', () => {
  test('accepts the six documented statuses', () => {
    for (const status of [
      'active',
      'not-connected',
      'not-configured',
      'expiring-soon',
      'expired',
      'reconnect-needed',
    ] as const) {
      expect(decodeOrThrow(connectionStatusSchema)(status)).toBe(status)
    }
  })

  test('rejects the legacy `connected` / `disconnected` labels and unknown values', () => {
    expect(() => decodeOrThrow(connectionStatusSchema)('connected')).toThrow()
    expect(() => decodeOrThrow(connectionStatusSchema)('disconnected')).toThrow()
    expect(() => decodeOrThrow(connectionStatusSchema)('healthy')).toThrow()
  })
})

describe('connectionRowActionSchema', () => {
  test('accepts the four documented row actions', () => {
    for (const action of ['connect', 'reconnect', 'disconnect', 'none'] as const) {
      expect(decodeOrThrow(connectionRowActionSchema)(action)).toBe(action)
    }
  })

  test('rejects an unknown row action', () => {
    expect(() => decodeOrThrow(connectionRowActionSchema)('authorize')).toThrow()
    expect(() => decodeOrThrow(connectionRowActionSchema)('')).toThrow()
  })
})

describe('connectionListItemSchema', () => {
  test('accepts a fully-populated oauth2 connection row', () => {
    const result = decodeOrThrow(connectionListItemSchema)(validListItem)
    expect(result.id).toBe('550e8400-e29b-41d4-a716-446655440000')
    expect(result.name).toBe('google-drive')
    expect(result.provider).toBe('google')
    expect(result.label).toBe('google-drive · google')
    expect(result.type).toBe('oauth2')
    expect(result.tokenCount).toBe(3)
    expect(result.expiresAt).toBe('2026-03-20T09:42:00.000Z')
    expect(result.status).toBe('active')
    expect(result.rowAction).toBe('disconnect')
  })

  test('accepts a tokenless apiKey connection (tokenCount 0, null expiry, active status, none rowAction)', () => {
    const result = decodeOrThrow(connectionListItemSchema)({
      ...validListItem,
      type: 'apiKey',
      tokenCount: 0,
      expiresAt: null,
      status: 'active',
      rowAction: 'none',
      renewal: 'none',
    })
    expect(result.tokenCount).toBe(0)
    expect(result.expiresAt).toBeNull()
    expect(result.status).toBe('active')
    expect(result.rowAction).toBe('none')
  })

  test('REJECTS a list item missing the required rowAction', () => {
    const { rowAction: _omit, ...withoutRowAction } = validListItem
    expect(() => decodeOrThrow(connectionListItemSchema)(withoutRowAction)).toThrow()
  })

  test('REJECTS a list item missing the required renewal, and an unknown one', () => {
    const { renewal: _omit, ...withoutRenewal } = validListItem
    expect(() => decodeOrThrow(connectionListItemSchema)(withoutRenewal)).toThrow()
    expect(() =>
      decodeOrThrow(connectionListItemSchema)({ ...validListItem, renewal: 'sometimes' })
    ).toThrow()
  })

  test('REJECTS a list item missing the required label, and an empty one', () => {
    const { label: _omit, ...withoutLabel } = validListItem
    expect(() => decodeOrThrow(connectionListItemSchema)(withoutLabel)).toThrow()
    expect(() => decodeOrThrow(connectionListItemSchema)({ ...validListItem, label: '' })).toThrow()
  })

  test('accepts a label that is the name alone, for a connection named after its provider', () => {
    const result = decodeOrThrow(connectionListItemSchema)({
      ...validListItem,
      name: 'expired-mock',
      provider: 'expired-mock',
      label: 'expired-mock',
    })
    expect(result.label).toBe('expired-mock')
  })

  test('rejects a negative tokenCount', () => {
    expect(() =>
      decodeOrThrow(connectionListItemSchema)({ ...validListItem, tokenCount: -1 })
    ).toThrow()
  })

  test('rejects an empty id and empty name', () => {
    expect(() => decodeOrThrow(connectionListItemSchema)({ ...validListItem, id: '' })).toThrow()
    expect(() => decodeOrThrow(connectionListItemSchema)({ ...validListItem, name: '' })).toThrow()
  })

  test('rejects a non-ISO expiresAt', () => {
    expect(() =>
      decodeOrThrow(connectionListItemSchema)({ ...validListItem, expiresAt: 'next week' })
    ).toThrow()
  })

  // ── SECURITY INVARIANT (S4): `.strict()` rejects any token / secret field ──
  test('REJECTS a credentials field (.strict — secret leak guard)', () => {
    expect(() =>
      decodeOrThrow(connectionListItemSchema)({
        ...validListItem,
        credentials: { clientSecret: 'shh' },
      })
    ).toThrow()
  })

  test('REJECTS an accessToken field (.strict — secret leak guard)', () => {
    expect(() =>
      decodeOrThrow(connectionListItemSchema)({ ...validListItem, accessToken: 'eyJ.secret.token' })
    ).toThrow()
  })

  test('REJECTS a refreshToken field (.strict — secret leak guard)', () => {
    expect(() =>
      decodeOrThrow(connectionListItemSchema)({
        ...validListItem,
        refreshToken: 'eyJ.refresh.token',
      })
    ).toThrow()
  })
})

describe('connectionListItemSchema — usage facts', () => {
  test('refuses a use carrying anything beyond its kind, name and label', () => {
    expect(() =>
      decodeOrThrow(connectionListItemSchema)({
        ...validListItem,
        usedBy: [{ kind: 'automation', name: 'x', label: 'X', props: { token: 'secret' } }],
      })
    ).toThrow()
  })
})

describe('connectionsListResponseSchema', () => {
  test('accepts a populated connection list', () => {
    const result = decodeOrThrow(connectionsListResponseSchema)({ connections: [validListItem] })
    expect(result.connections).toHaveLength(1)
  })

  test('accepts an empty connection list (app declares no connections)', () => {
    expect(decodeOrThrow(connectionsListResponseSchema)({ connections: [] }).connections).toEqual(
      []
    )
  })

  test('REJECTS a top-level extra key (.strict — no secret can ride along)', () => {
    expect(() =>
      decodeOrThrow(connectionsListResponseSchema)({
        connections: [validListItem],
        credentials: { leak: true },
      })
    ).toThrow()
  })

  test('rejects a list whose item carries a token field', () => {
    expect(() =>
      decodeOrThrow(connectionsListResponseSchema)({
        connections: [{ ...validListItem, accessToken: 'leak' }],
      })
    ).toThrow()
  })
})

describe('connectionUserTokenSchema', () => {
  test('accepts a secret-free per-user token row', () => {
    const result = decodeOrThrow(connectionUserTokenSchema)(validUserToken)
    expect(result.userId).toBe('user-abc')
    expect(result.expiresAt).toBe('2026-03-20T09:42:00.000Z')
    expect(result.status).toBe('active')
  })

  test('accepts a null expiresAt (long-lived token)', () => {
    expect(
      decodeOrThrow(connectionUserTokenSchema)({ ...validUserToken, expiresAt: null }).expiresAt
    ).toBeNull()
  })

  test('REJECTS an accessToken / refreshToken on a user row (.strict — secret leak guard)', () => {
    expect(() =>
      decodeOrThrow(connectionUserTokenSchema)({ ...validUserToken, accessToken: 'eyJ.leak' })
    ).toThrow()
    expect(() =>
      decodeOrThrow(connectionUserTokenSchema)({ ...validUserToken, refreshToken: 'eyJ.leak' })
    ).toThrow()
  })

  test('rejects an empty userId', () => {
    expect(() =>
      decodeOrThrow(connectionUserTokenSchema)({ ...validUserToken, userId: '' })
    ).toThrow()
  })
})

describe('connectionDetailResponseSchema', () => {
  test('accepts a connection header plus a per-user token roster', () => {
    const result = decodeOrThrow(connectionDetailResponseSchema)({
      connection: validListItem,
      tokens: [validUserToken, { ...validUserToken, userId: 'user-def', status: 'expired' }],
    })
    expect(result.connection.id).toBe(validListItem.id)
    expect(result.tokens).toHaveLength(2)
    expect(result.tokens[1]!.status).toBe('expired')
  })

  test('accepts an empty token roster (apiKey / unauthorized oauth2 connection)', () => {
    const result = decodeOrThrow(connectionDetailResponseSchema)({
      connection: { ...validListItem, type: 'apiKey', tokenCount: 0, expiresAt: null },
      tokens: [],
    })
    expect(result.tokens).toEqual([])
  })

  test('REJECTS a credentials field on the connection header (.strict — secret leak guard)', () => {
    expect(() =>
      decodeOrThrow(connectionDetailResponseSchema)({
        connection: { ...validListItem, credentials: { clientSecret: 'shh' } },
        tokens: [],
      })
    ).toThrow()
  })

  test('rejects a detail whose token row carries a secret', () => {
    expect(() =>
      decodeOrThrow(connectionDetailResponseSchema)({
        connection: validListItem,
        tokens: [{ ...validUserToken, refreshToken: 'leak' }],
      })
    ).toThrow()
  })
})

describe('connectionAuthorizeResponseSchema', () => {
  test('answers where to send the operator', () => {
    const body = { authorizationUrl: 'https://idp.example.com/authorize?state=s' }
    expect(decodeOrThrow(connectionAuthorizeResponseSchema)(body)).toEqual(body)
  })
})
