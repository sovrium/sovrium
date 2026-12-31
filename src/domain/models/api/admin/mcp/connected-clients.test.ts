/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  connectedAiClientSchema,
  connectedAiClientsResponseSchema,
  disconnectAiClientResponseSchema,
  type ConnectedAiClient,
} from './connected-clients'

const CLAUDE_FOR_MARGAUX = {
  id: 'grant_8f2c',
  name: 'Claude',
  identifiedBy: 'claude.ai',
  redirectOrigin: null,
  account: { id: 'user_41', name: 'Margaux Petit', email: 'margaux@atelier-nord.example' },
  connectedAt: '2026-12-03T09:12:00.000Z',
  lastActiveAt: '2026-12-04T08:40:31.000Z',
  access: 'read',
} satisfies ConnectedAiClient

describe('connectedAiClientSchema', () => {
  test('accepts a client identified by its metadata document', () => {
    expect(decodeOrThrow(connectedAiClientSchema)(CLAUDE_FOR_MARGAUX)).toEqual(CLAUDE_FOR_MARGAUX)
  })

  test('accepts a registered client that never obtained a token', () => {
    const registered = {
      ...CLAUDE_FOR_MARGAUX,
      name: null,
      identifiedBy: null,
      redirectOrigin: 'http://localhost:33418',
      lastActiveAt: null,
    }
    expect(decodeOrThrow(connectedAiClientSchema)(registered)).toEqual(registered)
  })

  test('says what the client may do, read or full, and nothing else', () => {
    expect(
      decodeOrThrow(connectedAiClientSchema)({ ...CLAUDE_FOR_MARGAUX, access: 'full' }).access
    ).toBe('full')
    expect(() =>
      decodeOrThrow(connectedAiClientSchema)({ ...CLAUDE_FOR_MARGAUX, access: 'admin' })
    ).toThrow()
  })

  test('rejects a row with no account', () => {
    const { account: _dropped, ...withoutAccount } = CLAUDE_FOR_MARGAUX
    expect(() => decodeOrThrow(connectedAiClientSchema)(withoutAccount)).toThrow()
  })

  test('publishes no token, secret, client id or scope', () => {
    // The operator needs who, what and when, and a way to end it. Anything
    // more is a credential or an invitation to read access into scopes, which
    // MCP decides by the account's role instead.
    expect(Object.keys(connectedAiClientSchema.fields).sort()).toEqual([
      'access',
      'account',
      'connectedAt',
      'id',
      'identifiedBy',
      'lastActiveAt',
      'name',
      'redirectOrigin',
    ])
  })
})

describe('connectedAiClientsResponseSchema', () => {
  test('accepts the empty list, the state of an instance nobody connected to', () => {
    expect(decodeOrThrow(connectedAiClientsResponseSchema)({ clients: [], total: 0 })).toEqual({
      clients: [],
      total: 0,
    })
  })

  test('accepts a populated list', () => {
    const parsed = decodeOrThrow(connectedAiClientsResponseSchema)({
      clients: [CLAUDE_FOR_MARGAUX],
      total: 1,
    })
    expect(parsed.clients[0]?.identifiedBy).toBe('claude.ai')
  })
})

describe('disconnectAiClientResponseSchema', () => {
  test('accepts only an ended grant', () => {
    expect(decodeOrThrow(disconnectAiClientResponseSchema)({ disconnected: true })).toEqual({
      disconnected: true,
    })
    expect(() => decodeOrThrow(disconnectAiClientResponseSchema)({ disconnected: false })).toThrow()
  })
})
