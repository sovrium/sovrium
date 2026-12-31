/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldsOpenedByRecordRoles } from './record-role-fields-service'
import type { App } from '@/domain/models/app'

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' })

const app = {
  name: 'site-visits',
  auth: { strategies: [{ type: 'emailAndPassword' }], scopeTables: ['sites'] },
  tables: [
    {
      id: 1,
      name: 'sites',
      fields: [text(1, 'address'), text(2, 'key_box'), text(3, 'margin')],
      permissions: {
        read: ['admin', 'member'],
        fields: [
          { field: 'key_box', read: ['admin', 'warden'] },
          { field: 'margin', read: ['admin'] },
        ],
      },
    },
  ],
} as unknown as App

const member = { role: 'member', groups: [], signedOut: false }
const read = { app, tableName: 'sites', reader: member }

describe('fieldsOpenedByRecordRoles', () => {
  test('names what a role held on one record shows, beyond the account role', () => {
    const rows = { admission: { kind: 'every-row' }, grants: new Map([['7', ['warden']]]) } as const
    expect(fieldsOpenedByRecordRoles(read, rows)).toEqual(['key_box'])
  })

  test('names none for a role held on a record the list does not admit', () => {
    const grants = new Map([['7', ['warden']]])
    const admission = { kind: 'granted-rows', ids: ['8'] } as const
    expect(fieldsOpenedByRecordRoles(read, { admission, grants })).toEqual([])
  })

  test('names none without an assignment', () => {
    const rows = { admission: { kind: 'every-row' }, grants: new Map() } as const
    expect(fieldsOpenedByRecordRoles(read, rows)).toEqual([])
  })
})
