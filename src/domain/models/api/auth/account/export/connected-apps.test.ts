/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { accountExportConnectedAppSchema, accountExportConnectedAppsField } from './connected-apps'

describe('accountExportConnectedAppSchema', () => {
  const app = {
    name: 'Claude',
    identifiedBy: null,
    redirectOrigin: 'http://localhost:33418',
    connectedAt: '2026-12-04T09:30:00.000Z',
    lastActiveAt: null,
    access: 'read' as const,
  }

  test('decodes a connected client named as the connected apps page names it', () => {
    expect(Schema.decodeSync(accountExportConnectedAppSchema)(app)).toEqual(app)
  })

  test('carries no id, token or client id: the extra keys are dropped', () => {
    const decoded = Schema.decodeSync(accountExportConnectedAppSchema)({
      ...app,
      id: 'client-row',
      clientId: 'https://claude.example/client.json',
      accessToken: 'secret',
    } as never)
    expect(Object.keys(decoded).sort()).toEqual([
      'access',
      'connectedAt',
      'identifiedBy',
      'lastActiveAt',
      'name',
      'redirectOrigin',
    ])
  })

  test('carries the access she gave the client, and refuses a word it does not know', () => {
    expect(
      Schema.decodeSync(accountExportConnectedAppSchema)({ ...app, access: 'full' }).access
    ).toBe('full')
    expect(() =>
      Schema.decodeUnknownSync(accountExportConnectedAppSchema)({ ...app, access: 'write' })
    ).toThrow()
  })

  test('the section is a list, empty for an account that connected nothing', () => {
    expect(Schema.decodeSync(accountExportConnectedAppsField)([])).toEqual([])
  })
})
