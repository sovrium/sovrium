/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { isAdminRole } from '@/domain/models/app/auth/permission-evaluation'
import { pagePayloadForReader } from './page-payload-for-reader'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

const CLOSED_LIKE_CONFIG_WORDS = ['content', 'subtitle', 'type', 'label', 'pace']

/**
 * `staff` opens to admins, `band` and its copied `tier` kept to them; `clients`
 * to everyone; `bios`, to admins, closes fields and options called like the
 * words a component is configured with; `offers`, to admins, grants its fields
 * each its own way.
 */
const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'staff',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        { id: 2, name: 'band', type: 'single-select', options: ['b7', 'b8'] },
        { id: 3, name: 'tier', type: 'single-line-text' },
      ],
      permissions: { read: ['admin'], fields: [{ field: 'band', read: ['admin'] }] },
    },
    {
      id: 2,
      name: 'clients',
      fields: [{ id: 1, name: 'band', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
    {
      id: 3,
      name: 'bios',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        {
          id: 2,
          name: 'squad',
          type: 'single-select',
          options: [
            'Design',
            { value: 'content', label: 'subtitle' },
            { value: 'ops', label: 'Operations' },
          ],
        },
        { id: 3, name: 'content', type: 'long-text', label: 'Their story' },
        { id: 4, name: 'subtitle', type: 'single-line-text' },
        { id: 5, name: 'type', type: 'single-line-text' },
        { id: 6, name: 'label', type: 'single-line-text' },
        {
          id: 7,
          name: 'pace',
          type: 'single-select',
          options: ['image', 'badge', 'Design', { value: 'value', label: 'type' }],
        },
      ],
      permissions: {
        read: ['admin'],
        fields: CLOSED_LIKE_CONFIG_WORDS.map((field) => ({ field, read: ['admin'] })),
      },
    },
    {
      id: 4,
      name: 'offers',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        { id: 2, name: 'amount', type: 'integer' },
        { id: 3, name: 'notes', type: 'long-text' },
        { id: 4, name: 'door_code', type: 'single-line-text', writeOnly: true },
      ],
      permissions: {
        read: ['admin'],
        fields: [
          { field: 'amount', read: ['admin', 'group:finance'] },
          { field: 'notes', read: ['admin', 'member'] },
        ],
      },
    },
  ],
} as unknown as App

const mapOf = (...names: readonly string[]): CallerTableView['permissionMap'] => ({
  table: { read: true, create: false, update: false, delete: false },
  fields: Object.fromEntries(names.map((name) => [name, { read: true, write: false }])),
})

/** The table API's answers: `staff` answers only an admin a map. */
const dbFor = (refusedValues?: readonly string[]) =>
  ({
    readTableAsCaller: async (_app: App, table: string, session: SessionInfo | undefined) => {
      if (table === 'clients') return { views: [], permissionMap: mapOf('band') }
      if (isAdminRole(session?.role)) {
        return { views: [], permissionMap: mapOf('full_name', 'band', 'tier') }
      }
      return { views: [], permissionMap: undefined, ...(refusedValues && { refusedValues }) }
    },
  }) as unknown as DataSourceDb

const as = (role: string) =>
  ({
    userId: `u-${role}`,
    role,
    email: `${role}@desk.example`,
    groups: [],
  }) as unknown as SessionInfo

const island = (props: unknown): string =>
  `<div data-island="table" data-island-props="${JSON.stringify(props).replaceAll('"', '&quot;')}"></div>`

const served = (
  props: unknown,
  session: SessionInfo | undefined,
  db: DataSourceDb = dbFor()
): Promise<string> => pagePayloadForReader(island(props), { app, session, db })

const GRID = {
  dataSource: { table: 'staff', view: 'directory' },
  columns: [{ field: 'full_name' }, { field: 'band', label: 'Current band' }, { field: 'tier' }],
}
const without = (...names: readonly string[]) => ({
  ...GRID,
  columns: GRID.columns.filter(({ field }) => !names.includes(field)),
})

describe('pagePayloadForReader: a table read through a view, answering its reader no map', () => {
  test('a declared column on a field she may not read leaves her page', async () => {
    expect(await served(GRID, as('member'))).toBe(island(without('band')))
  })

  test('a visitor is judged by the same rule', async () => {
    expect(await served(GRID, undefined)).toBe(island(without('band')))
  })

  test('a copied value her records leave out leaves it too', async () => {
    expect(await served(GRID, as('member'), dbFor(['tier']))).toBe(island(without('band', 'tier')))
  })

  test('an admin is served the payload whole', async () => {
    expect(await served(GRID, as('admin'))).toBe(island(GRID))
  })

  test('a form creating a record in the table keeps its field', async () => {
    const form = { table: 'staff', fields: [{ name: 'full_name' }, { name: 'band' }] }
    expect(await served(form, as('member'))).toBe(island(form))
  })

  test('an island on another table keeps its readable field of the same name', async () => {
    const other = { dataSource: { table: 'clients' }, columns: [{ field: 'band' }] }
    expect(await served(other, as('member'))).toBe(island(other))
  })
})

describe('pagePayloadForReader: whose fields a table read through a view tells', () => {
  const OFFERS = {
    dataSource: { table: 'offers', view: 'open' },
    columns: ['full_name', 'amount', 'notes', 'door_code'].map((field) => ({ field })),
  }
  const telling = (...names: readonly string[]): string =>
    island({ ...OFFERS, columns: names.map((field) => ({ field })) })
  const finance = { ...as('member'), groups: ['finance'] } as unknown as SessionInfo
  const guest = { ...as('member'), userId: GUEST_USER_ID } as unknown as SessionInfo

  test('a field her group opens is told to its member, not to another', async () => {
    expect(await served(OFFERS, finance)).toBe(telling('full_name', 'amount', 'notes', 'door_code'))
    expect(await served(OFFERS, as('member'))).toBe(telling('full_name', 'notes', 'door_code'))
  })

  test('a field open to members is not told to a visitor', async () => {
    expect(await served(OFFERS, undefined)).toBe(telling('full_name'))
  })

  test('a guest session reads as a visitor, whatever role it carries', async () => {
    const props = { ...OFFERS, columns: OFFERS.columns.slice(0, 3) }
    expect(await served(props, guest)).toBe(telling('full_name'))
  })

  test('a write-only field is named to a member its field rules admit', async () => {
    const props = { ...OFFERS, columns: [{ field: 'door_code' }, { field: 'amount' }] }
    expect(await served(props, as('member'))).toBe(telling('door_code'))
  })
})

describe('pagePayloadForReader: a closed field called like a config word', () => {
  const dataSource = { table: 'bios', view: 'directory' }
  const readers = [
    ['a member', as('member')],
    ['a visitor on a public view', undefined],
  ] as const

  for (const [who, session] of readers) {
    test(`leaves a gallery card its configuration, for ${who}`, async () => {
      const title = { type: 'text', content: '$record.full_name', props: { label: 'Name' } }
      const props = {
        dataSource,
        galleryCard: {
          image: 'cover',
          children: [title, { type: 'text', content: '$record.pace' }],
        },
      }
      expect(await served(props, session)).toBe(
        island({ dataSource, galleryCard: { image: 'cover', children: [title] } })
      )
    })

    test(`leaves a list item its lines, less those reading one, for ${who}`, async () => {
      const kept = { title: '$record.full_name', subtitle: '$record.squad', image: 'round' }
      const props = { dataSource, itemTemplate: { ...kept, badge: '$record.pace' } }
      expect(await served(props, session)).toBe(island({ dataSource, itemTemplate: kept }))
    })

    test(`leaves a board the choices of a field told to ${who}, and no other key`, async () => {
      const board = {
        dataSource,
        kanbanGroupBy: {
          field: 'squad',
          collapsed: ['content'],
          columnWidths: { content: '6rem' },
        },
        drag: { onDrop: [{ when: { value: 'content' }, action: { action: 'openSheet' } }] },
      }
      const labels = { Design: 'Design', content: 'subtitle' }
      const props = {
        ...board,
        columnLabels: { ...labels, badge: 'x', type: 'y', 'Their story': 1 },
      }
      expect(await served(props, session)).toBe(island({ ...board, columnLabels: labels }))
    })

    test(`reads a map nobody listed as one of fields and options, for ${who}`, async () => {
      const open = { Design: 1, squad: 1, Operations: 1 }
      const props = { dataSource, unheard: { ...open, label: 1, badge: 1 } }
      expect(await served(props, session)).toBe(island({ dataSource, unheard: open }))
    })

    test(`leaves a button only the values it sets on fields told to ${who}`, async () => {
      const action = { type: 'crud', operation: 'update', table: 'bios' }
      const data = { squad: 'Design', pace: 'badge', content: 'Hello' }
      expect(await served({ dataSource, action: { ...action, data } }, session)).toBe(
        island({ dataSource, action: { ...action, data: { squad: 'Design' } } })
      )
    })

    test(`leaves a grid the description and options of its fields, for ${who}`, async () => {
      const props = {
        dataSource,
        fieldMeta: {
          full_name: { type: 'single-line-text', label: 'Name' },
          squad: {
            type: 'single-select',
            label: 'Squad',
            options: [{ value: 'Design', label: 'Design', badge: 'soft', image: 'd.svg' }],
          },
        },
      }
      expect(await served(props, session)).toBe(island(props))
    })
  }
})

/** An island no code knows, with a map keyed by field no list declares. */
const payload = (view: string) => ({
  dataSource: { table: 'staff', view },
  shadedBy: 'tier',
  tonePerField: { full_name: 'info', tier: 'error' },
})

describe('pagePayloadForReader: a table read through a view that lists its fields', () => {
  const listing = {
    ...app,
    tables: (app.tables ?? []).map((table) =>
      table.name === 'staff'
        ? { ...table, views: [{ id: 'short', name: 'Short list', fields: ['full_name'] }] }
        : table
    ),
  } as unknown as App
  const servedOf = (view: string, role: string) =>
    pagePayloadForReader(island(payload(view)), { app: listing, session: as(role), db: dbFor() })

  test('names the fields listed alone, by the id of the view and by its name', async () => {
    for (const view of ['short', 'Short list']) {
      expect(await servedOf(view, 'member')).toBe(
        island({ dataSource: { table: 'staff', view }, tonePerField: { full_name: 'info' } })
      )
    }
  })

  test('an admin is served the payload whole', async () => {
    expect(await servedOf('short', 'admin')).toBe(island(payload('short')))
  })
})
