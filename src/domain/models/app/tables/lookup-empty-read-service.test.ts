/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emptyLookupReadNotices } from './lookup-empty-read-service'
import type { App } from '@/domain/models/app'

type Variant = 'hidden' | 'open' | 'hidden-lookup'

/**
 * Desks every signed-in role reads, copying a staff address and a badge code.
 * Each table names one field rule so the others inherit its read, rather than
 * the built-in viewer defaults, which hide every lookup from `viewer`.
 */
const desksApp = (variant: Variant, extra: Partial<App> = {}): App =>
  ({
    name: 'office-desks',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'staff',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' },
          { id: 2, name: 'home_address', type: 'single-line-text' },
        ],
        permissions: {
          read: 'authenticated',
          fields: [
            { field: 'full_name', read: 'authenticated' },
            ...(variant === 'open' ? [] : [{ field: 'home_address', read: ['admin', 'member'] }]),
          ],
        },
      },
      {
        id: 2,
        name: 'badges',
        fields: [{ id: 1, name: 'code', type: 'single-line-text' }],
        permissions: {
          read: variant === 'open' ? 'authenticated' : ['admin', 'member'],
          fields: [{ field: 'code', read: 'authenticated' }],
        },
      },
      {
        id: 3,
        name: 'desks',
        fields: [
          { id: 1, name: 'spot', type: 'single-line-text' },
          {
            id: 2,
            name: 'occupant',
            type: 'relationship',
            relatedTable: 'staff',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'badge',
            type: 'relationship',
            relatedTable: 'badges',
            relationType: 'many-to-one',
          },
          {
            id: 4,
            name: 'occupant_name',
            type: 'lookup',
            relationshipField: 'occupant',
            relatedField: 'full_name',
          },
          {
            id: 5,
            name: 'occupant_address',
            type: 'lookup',
            relationshipField: 'occupant',
            relatedField: 'home_address',
          },
          {
            id: 6,
            name: 'badge_code',
            type: 'lookup',
            relationshipField: 'badge',
            relatedField: 'code',
          },
        ],
        permissions: {
          read: 'authenticated',
          fields: [
            { field: 'spot', read: 'authenticated' },
            ...(variant === 'hidden-lookup'
              ? [
                  { field: 'occupant_address', read: ['admin', 'member'] },
                  { field: 'badge_code', read: ['admin', 'member'] },
                ]
              : []),
          ],
        },
      },
    ],
    ...extra,
  }) as unknown as App

describe('emptyLookupReadNotices', () => {
  test('names a lookup whose related field or table a reading role may not read', () => {
    expect(emptyLookupReadNotices(desksApp('hidden'))).toEqual([
      'Lookup "occupant_address" on table "desks" copies "home_address" of table "staff", which role "viewer" may not read: it reads empty for that role.',
      'Lookup "badge_code" on table "desks" copies table "badges", which role "viewer" may not read: it reads empty for that role.',
    ])
  })

  test('says nothing when every role may read what the lookups copy', () => {
    expect(emptyLookupReadNotices(desksApp('open'))).toEqual([])
  })

  test('leaves out a role already refused the lookup field itself', () => {
    expect(emptyLookupReadNotices(desksApp('hidden-lookup'))).toEqual([])
  })

  test('lists several roles together, custom roles included, admin-equivalent ones never', () => {
    const app = desksApp('hidden', {
      auth: {
        strategies: [{ type: 'emailAndPassword' }],
        roles: [
          { name: 'contractor', level: 20 },
          { name: 'director', level: 90 },
        ],
      },
    } as unknown as Partial<App>)
    const notices = emptyLookupReadNotices(app)
    expect(notices).toHaveLength(2)
    expect(notices[0]).toContain('which roles "contractor", "viewer" may not read')
    expect(notices[0]).toContain('it reads empty for them.')
    expect(notices.join('\n')).not.toContain('director')
  })

  test('leaves out viewer when the built-in defaults already hide the lookup from it', () => {
    const app = desksApp('hidden')
    const tables = (app.tables ?? []).map((table) =>
      table.name === 'desks' ? { ...table, permissions: { read: 'authenticated' } } : table
    )
    expect(emptyLookupReadNotices({ ...app, tables } as unknown as App)).toEqual([])
  })

  test('is empty for an app without auth', () => {
    const { auth: _auth, ...rest } = desksApp('hidden')
    expect(emptyLookupReadNotices(rest as App)).toEqual([])
  })
})
