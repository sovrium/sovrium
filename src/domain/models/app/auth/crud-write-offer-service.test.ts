/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isCrudWriteOffered } from './crud-write-offer-service'
import type { SessionInfo } from './session-info'
import type { App } from '@/domain/models/app'

const tablesWith = (permissions: object | undefined): App['tables'] =>
  [{ id: 1, name: 'orders', fields: [], permissions }] as unknown as App['tables']

const as = (role: string, rest: Partial<SessionInfo> = {}): SessionInfo => ({
  userId: 'u1',
  role,
  ...rest,
})

describe('isCrudWriteOffered', () => {
  test('restricts nobody where the table declares no grant, or an empty one', () => {
    const undeclared = [undefined, {}, { create: [] }]
    undeclared.forEach((permissions) =>
      expect(isCrudWriteOffered('create', 'orders', tablesWith(permissions), undefined)).toBe(true)
    )
  })

  test('judges each write on its own grant', () => {
    const tables = tablesWith({ create: 'authenticated', update: ['editor'], delete: ['admin'] })
    expect(isCrudWriteOffered('create', 'orders', tables, as('member'))).toBe(true)
    expect(isCrudWriteOffered('create', 'orders', tables, undefined)).toBe(false)
    expect(isCrudWriteOffered('update', 'orders', tables, as('member'))).toBe(false)
    expect(isCrudWriteOffered('update', 'orders', tables, as('editor'))).toBe(true)
    expect(isCrudWriteOffered('delete', 'orders', tables, as('editor'))).toBe(false)
  })

  test('lets the top role past a role list, and a group in unless she is a viewer', () => {
    const tables = tablesWith({ create: ['group:workshop'] })
    const groups = ['workshop']
    expect(isCrudWriteOffered('create', 'orders', tables, as('member', { groups }))).toBe(true)
    expect(isCrudWriteOffered('create', 'orders', tables, as('viewer', { groups }))).toBe(false)
    expect(
      isCrudWriteOffered('create', 'orders', tables, as('owner', { isUnrestricted: true }))
    ).toBe(true)
  })
})
