/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { prototypeStoreOf } from './page-app'
import type { App } from '@/domain/models/app'

const HARBOUR = {
  name: 'harbour',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'skipper' }] },
  tables: [
    {
      id: 1,
      name: 'vessels',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: ['skipper'], update: ['skipper'] },
    },
    { id: 2, name: 'berths', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
  ],
} as unknown as App

describe("prototypeStoreOf's writes", () => {
  const writes = prototypeStoreOf(HARBOUR, [], undefined, {}).writes ?? {}

  test('an admin writes through a rule that names only other roles, as the records API lets her', () => {
    expect(writes['admin']?.['vessels']).toEqual({
      create: true,
      update: true,
      delete: true,
      toggle: true,
    })
  })

  test('a role a rule names writes what it names, and nothing the table leaves undeclared to it', () => {
    expect(writes['skipper']?.['vessels']?.['create']).toBe(true)
    expect(writes['member']?.['vessels']?.['create']).toBe(false)
  })

  test('a viewer writes nothing to a table that declares no write', () => {
    expect(writes['viewer']?.['berths']).toEqual({
      create: false,
      update: false,
      delete: false,
      toggle: false,
    })
  })

  test('an app without auth gates no write', () => {
    const { auth: _auth, ...open } = HARBOUR as unknown as Record<string, unknown>
    expect(prototypeStoreOf(open as unknown as App, [], undefined, {}).writes).toBeUndefined()
  })
})
