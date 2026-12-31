/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  connectionAccessSchema,
  connectedAppAccessRequestSchema,
  connectedAppDisconnectResponseSchema,
  connectedAppsResponseSchema,
} from './connected-apps'
import type { ConnectionAccess } from '@/domain/models/app/auth/oauth-connection-access-service'
import type { Schema } from 'effect'

const claude = {
  id: 'f3c1a9e0',
  name: 'Claude',
  identifiedBy: 'claude.ai',
  redirectOrigin: null,
  connectedAt: '2026-12-04T09:30:00.000Z',
  lastActiveAt: '2026-12-04T10:15:00.000Z',
  role: 'member',
  tables: ['deals', 'quotes'],
  automations: [],
  access: 'read',
}

describe('connectedAppsResponseSchema', () => {
  test('a client identified by its metadata document decodes with its host', () => {
    const decoded = decodeOrThrow(connectedAppsResponseSchema)({ connections: [claude] })
    expect(decoded.connections[0]?.identifiedBy).toBe('claude.ai')
  })

  test('a registered client names its redirect origin, and may never have been active', () => {
    const decoded = decodeOrThrow(connectedAppsResponseSchema)({
      connections: [
        {
          ...claude,
          name: null,
          identifiedBy: null,
          redirectOrigin: 'http://localhost:33418',
          lastActiveAt: null,
          tables: [],
        },
      ],
    })
    expect(decoded.connections[0]?.redirectOrigin).toBe('http://localhost:33418')
    expect(decoded.connections[0]?.tables).toEqual([])
  })

  test('a person with no connection gets an empty list', () => {
    expect(decodeOrThrow(connectedAppsResponseSchema)({ connections: [] })).toEqual({
      connections: [],
    })
  })

  test('a row names the manual automations the client may start, beside its tables', () => {
    const decoded = decodeOrThrow(connectedAppsResponseSchema)({
      connections: [{ ...claude, access: 'full', automations: ['send-weekly-digest'] }],
    })
    expect(decoded.connections[0]?.automations).toEqual(['send-weekly-digest'])
  })

  test('an automation name must be text', () => {
    expect(() =>
      decodeOrThrow(connectedAppsResponseSchema)({
        connections: [{ ...claude, automations: [42] }],
      })
    ).toThrow()
  })

  test('a row without its automations is refused: the wire always says what it may start', () => {
    const { automations: _automations, ...withoutAutomations } = claude
    expect(() =>
      decodeOrThrow(connectedAppsResponseSchema)({ connections: [withoutAutomations] })
    ).toThrow()
  })

  test('a row without the role the client acts as is refused', () => {
    const { role: _role, ...withoutRole } = claude
    expect(() =>
      decodeOrThrow(connectedAppsResponseSchema)({ connections: [withoutRole] })
    ).toThrow()
  })
})

describe('what a connection may do', () => {
  test('a row says read or full, and nothing else', () => {
    expect(
      decodeOrThrow(connectedAppsResponseSchema)({ connections: [{ ...claude, access: 'full' }] })
        .connections[0]?.access
    ).toBe('full')
    expect(() =>
      decodeOrThrow(connectedAppsResponseSchema)({ connections: [{ ...claude, access: 'admin' }] })
    ).toThrow()
  })

  test('a change asks for read or full', () => {
    expect(decodeOrThrow(connectedAppAccessRequestSchema)({ access: 'read' })).toEqual({
      access: 'read',
    })
    expect(() => decodeOrThrow(connectedAppAccessRequestSchema)({ access: 'admin' })).toThrow()
    expect(() => decodeOrThrow(connectedAppAccessRequestSchema)({})).toThrow()
  })
})

describe('connectedAppDisconnectResponseSchema', () => {
  test('accepts { disconnected: true } and nothing else', () => {
    expect(decodeOrThrow(connectedAppDisconnectResponseSchema)({ disconnected: true })).toEqual({
      disconnected: true,
    })
    expect(() =>
      decodeOrThrow(connectedAppDisconnectResponseSchema)({ disconnected: false })
    ).toThrow()
  })
})

describe('connectionAccessSchema', () => {
  test('accepts exactly the words the connection-access rule knows', () => {
    // Both directions at the type level: every rule word is on the wire, and nothing else
    type Wire = Schema.Schema.Type<typeof connectionAccessSchema>
    const ruleOnWire: [ConnectionAccess] extends [Wire] ? true : false = true
    const wireInRule: [Wire] extends [ConnectionAccess] ? true : false = true
    expect([ruleOnWire, wireInRule]).toEqual([true, true])
    expect(() => decodeOrThrow(connectionAccessSchema)('write')).toThrow()
  })
})
