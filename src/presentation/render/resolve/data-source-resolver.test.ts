/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolvePageDataSources } from './data-source-resolver'
import { gateNestedTableBinding } from './nested-table-gates'
import { injectRecordIntoNestedSingleMode } from './page-collection-resolver'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

const db: DataSourceDb = {
  fetchRecords: async () => [{ id: 1, title: 'row' }],
  countRecords: async () => 1,
  fetchSingleRecord: async () => ({ id: 1, title: 'row' }),
  fetchUserAssignments: async () => [],
  // Every row admitted: these tests judge the read gates, not the list's admission.
  readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
}

const table = (name: string, permissions: Record<string, unknown>) => ({
  id: name.length,
  name,
  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
  permissions,
})

const buildApp = (withAuth: boolean): App =>
  ({
    name: 'resolver-probe',
    ...(withAuth && { auth: { strategies: [{ type: 'emailAndPassword' }] } }),
    tables: [
      table('salaries', { read: ['admin'], create: 'all' }),
      table('notes', { read: 'all', create: 'all', update: 'all' }),
    ],
  }) as unknown as App

const grid = (tableName: string) => ({
  type: 'table',
  dataSource: { table: tableName },
  columns: [{ field: 'title' }],
})

const member: SessionInfo = { userId: 'u1', role: 'member' }

async function resolve(
  components: readonly unknown[],
  options: { readonly session?: SessionInfo; readonly auth?: boolean } = {}
): Promise<readonly Record<string, unknown>[]> {
  const page = { name: 'p', path: '/', components } as unknown as Page
  const out = await resolvePageDataSources(
    page,
    buildApp(options.auth ?? true),
    {},
    {
      session: options.session,
      db,
    }
  )
  return (out as Page).components as unknown as readonly Record<string, unknown>[]
}

const firstChild = (node: Record<string, unknown> | undefined) =>
  (node?.['children'] as readonly Record<string, unknown>[])[0]

describe('resolvePageDataSources — table read gate', () => {
  test('a top-level grid over an unreadable table carries no binding and no columns', async () => {
    const [denied] = await resolve([grid('salaries')])
    expect(denied?.['dataSource']).toBeUndefined()
    expect(denied?.['columns']).toBeUndefined()
    expect(denied?.['type']).toBe('table')
  })

  test('the same grid one container down is denied the same way', async () => {
    const [section] = await resolve([{ type: 'section', children: [grid('salaries')] }])
    const denied = firstChild(section)
    expect(denied?.['dataSource']).toBeUndefined()
    expect(denied?.['columns']).toBeUndefined()
  })

  test('a grid placed in a responsive breakpoint is denied the same way', async () => {
    const [section] = await resolve([
      { type: 'section', responsive: { md: { children: [grid('salaries')] } } },
    ])
    const responsive = section?.['responsive'] as Record<string, Record<string, unknown>>
    const denied = firstChild(responsive['md'])
    expect(denied?.['dataSource']).toBeUndefined()
    expect(denied?.['columns']).toBeUndefined()
  })
})

describe('resolvePageDataSources — nested table write gates', () => {
  test('a visitor with no session is offered neither create nor edit, whatever the grant', async () => {
    const [section] = await resolve([{ type: 'section', children: [grid('notes')] }])
    const props = firstChild(section)?.['props'] as Record<string, unknown>
    expect(props['_canCreate']).toBe(false)
    expect(props['_canUpdate']).toBe(false)
  })

  test('a signed-in caller the grant names is offered both', async () => {
    const [section] = await resolve([{ type: 'section', children: [grid('notes')] }], {
      session: member,
    })
    const props = firstChild(section)?.['props'] as Record<string, unknown>
    expect(props['_canCreate']).toBe(true)
    expect(props['_canUpdate']).toBe(true)
  })

  test('without auth, a grid on a table not open to everyone is emptied, and one that is carries only the writes refused', async () => {
    const [closed] = await resolve([{ type: 'section', children: [grid('salaries')] }], {
      auth: false,
    })
    expect(firstChild(closed)).toEqual({ type: 'table', props: { _dataSourceBound: true } })
    const [open] = await resolve([{ type: 'section', children: [grid('notes')] }], {
      auth: false,
    })
    expect(firstChild(open)?.['props']).toEqual({ _canDelete: false })
  })
})

describe('gateNestedTableBinding — view-bound grids', () => {
  const app = buildApp(true)

  test('a nested grid bound to a view keeps its binding and carries the table write gates', () => {
    const viewGrid = {
      type: 'table',
      dataSource: { table: 'salaries', view: 'public_salaries' },
      columns: [{ field: 'title' }],
    } as unknown as Component
    const gated = gateNestedTableBinding(viewGrid, { app, session: undefined }) as unknown as {
      readonly dataSource: unknown
      readonly props: Record<string, unknown>
    }
    expect(gated.dataSource).toEqual({ table: 'salaries', view: 'public_salaries' })
    expect(gated.props['_canCreate']).toBe(false)
    expect(gated.props['_canUpdate']).toBe(false)
  })

  test('the same grid without a view is still gated by the table grant', () => {
    const gated = gateNestedTableBinding(grid('salaries') as unknown as Component, {
      app,
      session: undefined,
    }) as unknown as Record<string, unknown>
    expect(gated['dataSource']).toBeUndefined()
  })
})

const pageRecord = { id: 7, title: 'Why we self-host', salary: 90_000 }

/** A form the page-level binding already stamped with the page's record. */
const inheritedForm = (tableName: string, children?: readonly unknown[]) => ({
  type: 'form',
  dataSource: { table: tableName },
  action: { type: 'crud', operation: 'update', table: tableName },
  props: { _dataSourceBound: true, _record: pageRecord },
  ...(children !== undefined && { children }),
})

const staffApp = (read: unknown): App =>
  ({
    name: 'inherited-record-probe',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'staff',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'salary', type: 'currency' },
        ],
        permissions: { read, fields: [{ field: 'salary', read: ['admin'] }] },
      },
    ],
  }) as unknown as App

const countingDb = () => {
  const calls = { list: 0 }
  const probe: DataSourceDb = {
    ...db,
    fetchRecords: async () => {
      calls.list += 1
      return [
        { id: 1, title: 'row one' },
        { id: 2, title: 'row two' },
      ]
    },
  }
  return { calls, probe }
}

const resolveWith = async (
  components: readonly unknown[],
  app: App,
  session: SessionInfo | undefined,
  probe: DataSourceDb
) => {
  const page = { name: 'p', path: '/', components } as unknown as Page
  const out = await resolvePageDataSources(page, app, {}, { session, db: probe })
  return (out as Page).components as unknown as readonly Record<string, unknown>[]
}

const recordOf = (node: Record<string, unknown> | undefined) =>
  (node?.['props'] as Record<string, unknown> | undefined)?.['_record']

const postForm = (action: Record<string, unknown> | undefined, table = 'posts') =>
  ({
    type: 'form',
    dataSource: { table },
    ...(action !== undefined && { action }),
  }) as unknown as Component

describe('resolvePageDataSources — a form holding the record its page handed down', () => {
  test('at the top level it keeps its record and runs no list query', async () => {
    const { calls, probe } = countingDb()
    const [form] = await resolveWith([inheritedForm('notes')], buildApp(false), undefined, probe)
    expect(recordOf(form)).toEqual(pageRecord)
    expect(calls.list).toBe(0)
  })

  test('its children are not repeated once per table row', async () => {
    const { probe } = countingDb()
    const child = { type: 'text', content: 'Editing $record.title' }
    const [form] = await resolveWith(
      [inheritedForm('notes', [child])],
      buildApp(false),
      undefined,
      probe
    )
    expect(form?.['children']).toEqual([child])
  })

  test('a column the caller may not read is not handed to the form', async () => {
    const { probe } = countingDb()
    const [form] = await resolveWith([inheritedForm('staff')], staffApp('all'), member, probe)
    expect(recordOf(form)).toEqual({ id: 7, title: 'Why we self-host' })
  })

  test('the same form one container down is trimmed the same way', async () => {
    const { probe } = countingDb()
    const [section] = await resolveWith(
      [{ type: 'section', children: [inheritedForm('staff')] }],
      staffApp('all'),
      member,
      probe
    )
    expect(recordOf(firstChild(section))).toEqual({ id: 7, title: 'Why we self-host' })
  })

  test('a caller who may not read the table gets the form with no record', async () => {
    const { probe } = countingDb()
    const [top] = await resolveWith([inheritedForm('staff')], staffApp(['admin']), member, probe)
    const [section] = await resolveWith(
      [{ type: 'section', children: [inheritedForm('staff')] }],
      staffApp(['admin']),
      member,
      probe
    )
    expect(recordOf(top)).toBeUndefined()
    expect(recordOf(firstChild(section))).toBeUndefined()
  })
})

describe('injectRecordIntoNestedSingleMode — which forms inherit the page record', () => {
  const record = { id: 3, title: 'post' }
  const inherits = (component: Component) =>
    (
      injectRecordIntoNestedSingleMode(
        { type: 'section', children: [component] } as unknown as Component,
        record,
        'posts'
      ).children?.[0] as Component
    ).props?._record !== undefined

  test('a mode-less update form on the page table inherits', () => {
    expect(inherits(postForm({ type: 'crud', operation: 'update', table: 'posts' }))).toBe(true)
  })

  test('a create form, a form on another table and a crud action on another table do not', () => {
    expect(inherits(postForm({ type: 'crud', operation: 'create', table: 'posts' }))).toBe(false)
    expect(inherits(postForm(undefined, 'authors'))).toBe(false)
    expect(inherits(postForm({ type: 'crud', operation: 'update', table: 'authors' }))).toBe(false)
  })

  test('a mode-less record-field on the page table does not inherit', () => {
    const field = { type: 'record-field', dataSource: { table: 'posts' } } as unknown as Component
    expect(inherits(field)).toBe(false)
  })
})

const reviewRow = {
  id: 1,
  name: 'Jordan Pike',
  job_title: 'Staff engineer',
  manager_id: 'u1',
  phone_extension: 'ext. 4417',
  salary: 187_500,
}

const reviewApp = {
  name: 'single-mode-probe',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'job_title', type: 'single-line-text' },
        { id: 3, name: 'manager_id', type: 'single-line-text' },
        { id: 4, name: 'phone_extension', type: 'single-line-text' },
        { id: 5, name: 'salary', type: 'integer' },
      ],
      permissions: {
        read: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [{ field: 'salary', read: ['admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'manager_id', operator: 'eq', value: '$currentUser.id' } },
      },
    },
  ],
} as unknown as App

const reviewForm = {
  type: 'form',
  dataSource: { table: 'employees', mode: 'single', param: 'id' },
  fields: [{ field: 'name' }, { field: 'jobTitle' }, { field: 'salary' }],
  action: { type: 'crud', operation: 'update', table: 'employees' },
}

const resolveReview = async (row: Record<string, unknown>, session: SessionInfo) => {
  const probe: DataSourceDb = { ...db, fetchSingleRecord: async () => row }
  const page = { name: 'p', path: '/', components: [reviewForm] } as unknown as Page
  return resolvePageDataSources(page, reviewApp, { id: '1' }, { session, db: probe })
}

const propsOf = (out: unknown) =>
  ((out as Page).components?.[0] as unknown as Record<string, unknown>)['props'] as Record<
    string,
    unknown
  >

describe('resolvePageDataSources — a single-mode form answers the records API gates', () => {
  test('it carries only the listed fields the visitor may read, plus the id', async () => {
    const props = propsOf(await resolveReview(reviewRow, member))
    expect(props['_record']).toEqual({ id: 1, name: 'Jordan Pike', job_title: 'Staff engineer' })
    expect(props['_unreadableFields']).toEqual(['salary'])
  })

  test('an admin receives the restricted field and no input is withheld', async () => {
    const admin: SessionInfo = { userId: 'a1', role: 'admin' }
    const props = propsOf(await resolveReview(reviewRow, admin))
    expect(props['_record']).toEqual({
      id: 1,
      name: 'Jordan Pike',
      job_title: 'Staff engineer',
      salary: 187_500,
    })
    expect(props['_unreadableFields']).toBeUndefined()
  })

  test('a row the row-level rule hides answers like a row that does not exist', async () => {
    const out = await resolveReview({ ...reviewRow, manager_id: 'someone-else' }, member)
    expect(out).toBeUndefined()
  })
})

describe('resolvePageDataSources — a search binding serialises only readable columns', () => {
  const searchList = {
    type: 'list',
    dataSource: { table: 'employees', mode: 'search', searchFields: ['name'] },
    children: [{ type: 'text', content: '$record.name' }],
  }

  const resolveSearch = async (session: SessionInfo) => {
    const probe: DataSourceDb = { ...db, fetchRecords: async () => [reviewRow] }
    const page = { name: 'p', path: '/', components: [searchList] } as unknown as Page
    return propsOf(await resolvePageDataSources(page, reviewApp, {}, { session, db: probe }))
  }

  test('a column the visitor may not read is absent from the serialised rows', async () => {
    const records = JSON.parse((await resolveSearch(member))['_searchRecords'] as string)
    expect(records[0]).toMatchObject({ name: 'Jordan Pike' })
    expect(records[0]).not.toHaveProperty('salary')
  })

  test('an admin still receives every column', async () => {
    const admin: SessionInfo = { userId: 'a1', role: 'admin' }
    const records = JSON.parse((await resolveSearch(admin))['_searchRecords'] as string)
    expect(records[0]).toHaveProperty('salary', 187_500)
  })
})
