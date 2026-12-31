/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ENGINE_STAMPED_DATE_FIELD_TYPES,
  engineKeptWriteName,
  hiddenWriteNames,
  knowsEveryField,
  mayUseField,
  namesEngineColumn,
  undeclaredWriteName,
  type EngineNameScope,
  type EngineNameWriter,
} from './field-name-write-validation'
import type { App } from '@/domain/models/app'

/** Projects whose budget and margin only finance reads; suppliers open to every member. */
const app = {
  name: 'budgets',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'budget', type: 'integer' },
        { id: 3, name: 'margin', type: 'formula', formula: 'budget * 0.1' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [
          { field: 'budget', read: ['admin', 'group:finance'] },
          { field: 'margin', read: ['admin', 'group:finance'] },
        ],
      },
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'city', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
  ],
} as unknown as App

const nina = { role: 'member', groups: [] as readonly string[] }
const finance = { role: 'member', groups: ['finance'] as readonly string[] }
const admin = { role: 'admin', groups: [] as readonly string[] }

describe('knowsEveryField', () => {
  test('a member kept from the budget does not know every field; finance and an admin do', () => {
    expect(knowsEveryField(app, 'projects', nina)).toBe(false)
    expect(knowsEveryField(app, 'projects', finance)).toBe(true)
    expect(knowsEveryField(app, 'projects', admin)).toBe(true)
    expect(knowsEveryField(app, 'suppliers', nina)).toBe(true)
  })
})

describe('mayUseField', () => {
  test('a field she may neither read nor write is not one she may use; finance and an admin may', () => {
    expect(mayUseField(app, 'projects', nina, 'name')).toBe(true)
    expect(mayUseField(app, 'projects', nina, 'budget')).toBe(false)
    expect(mayUseField(app, 'projects', finance, 'budget')).toBe(true)
    expect(mayUseField(app, 'projects', admin, 'margin')).toBe(true)
  })

  test('a field she may write but not read is one she may use', () => {
    const suggestions = {
      name: 'box',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [
        {
          id: 1,
          name: 'notes',
          fields: [{ id: 1, name: 'note', type: 'long-text' }],
          permissions: {
            read: 'authenticated',
            create: 'authenticated',
            fields: [{ field: 'note', read: ['admin'], write: ['member'] }],
          },
        },
      ],
    } as unknown as App
    expect(mayUseField(suggestions, 'notes', nina, 'note')).toBe(true)
    expect(knowsEveryField(suggestions, 'notes', nina)).toBe(true)
  })
})

describe('hiddenWriteNames', () => {
  test('an undeclared name is hidden exactly as a field she may not write, and so is a computed one she may not read', () => {
    expect(hiddenWriteNames(app, 'projects', nina, { name: 'a', budget: 1 })).toEqual(['budget'])
    expect(hiddenWriteNames(app, 'projects', nina, { name: 'a', bonus: 1 })).toEqual(['bonus'])
    expect(hiddenWriteNames(app, 'projects', nina, { margin: 1 })).toEqual(['margin'])
  })

  test('engine columns are never hidden, and a caller who knows every field has no hidden undeclared name', () => {
    expect(hiddenWriteNames(app, 'projects', nina, { name: 'a', created_by: 'x' })).toEqual([])
    expect(hiddenWriteNames(app, 'projects', admin, { bonus: 1 })).toEqual([])
    expect(hiddenWriteNames(app, 'suppliers', nina, { citty: 'Brest' })).toEqual([])
  })
})

describe('engineKeptWriteName', () => {
  /** A table of `fields`, open to every signed-in person, written by `writer`. */
  const onTable = (
    fields: readonly (string | { readonly name: string; readonly read?: readonly string[] })[],
    writer: EngineNameWriter = 'system'
  ): EngineNameScope => ({
    app: {
      name: 'harbour',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [
        {
          id: 1,
          name: 'visits',
          fields: fields.map((field, index) => ({
            id: index + 1,
            name: typeof field === 'string' ? field : field.name,
            type: 'single-line-text',
          })),
          permissions: {
            read: 'authenticated',
            create: 'authenticated',
            update: 'authenticated',
            fields: fields.flatMap((field) =>
              typeof field === 'string' || field.read === undefined
                ? []
                : [{ field: field.name, read: field.read, write: field.read }]
            ),
          },
        },
      ],
    } as unknown as App,
    tableName: 'visits',
    writer,
  })
  const projects: EngineNameScope = { app, tableName: 'projects', writer: admin }
  const visits = onTable(['place', 'created_by'])
  const engineNames = [
    'id',
    'created_at',
    'updated_at',
    'deleted_at',
    'created_by',
    'updated_by',
    'deleted_by',
  ]

  test('each column the engine keeps, undeclared, is refused on a create and on an update', () => {
    for (const name of engineNames) {
      expect(engineKeptWriteName(projects, [{ name: 'a', [name]: 'x' }], 'create')).toBe(name)
      expect(engineKeptWriteName(projects, [{ [name]: 'x' }], 'update')).toBe(name)
    }
  })

  test('it is judged on the whole payload, whatever else it names', () => {
    expect(engineKeptWriteName(projects, [{ budget: 1, created_at: 'x' }], 'create')).toBe(
      'created_at'
    )
    expect(engineKeptWriteName(projects, [{ bonus: 1, deleted_at: 'x' }], 'update')).toBe(
      'deleted_at'
    )
    expect(
      engineKeptWriteName(projects, [{ name: 'a' }, { name: 'b', deleted_by: 'x' }], 'create')
    ).toBe('deleted_by')
  })

  test('a field the table declares under such a name keeps its own rule', () => {
    expect(engineKeptWriteName(visits, [{ place: 'Quay', created_by: 'x' }], 'create')).toBe(
      undefined
    )
    expect(engineKeptWriteName(visits, [{ created_by: 'x' }], 'update')).toBe(undefined)
  })

  test('a declared field the writer may neither read nor write is refused as an undeclared one', () => {
    const hidden = (writer: EngineNameWriter) =>
      onTable(['place', { name: 'created_by', read: ['admin'] }], writer)
    // Hidden from a member: answered as on a table declaring no such field.
    expect(engineKeptWriteName(hidden(nina), [{ place: 'Quay', created_by: 'x' }], 'create')).toBe(
      'created_by'
    )
    expect(engineKeptWriteName(onTable(['place'], nina), [{ created_by: 'x' }], 'create')).toBe(
      'created_by'
    )
    expect(engineKeptWriteName(hidden(nina), [{ created_by: 'x' }], 'update')).toBe('created_by')
    // An admin may use it, and the system writes as no one: its own rule holds.
    expect(engineKeptWriteName(hidden(admin), [{ created_by: 'x' }], 'create')).toBe(undefined)
    expect(engineKeptWriteName(hidden('system'), [{ created_by: 'x' }], 'update')).toBe(undefined)
  })

  test('a name in another letter case is refused as the engine column it reaches on SQLite', () => {
    const authored = onTable(['created_by'])
    expect(engineKeptWriteName(projects, [{ DELETED_AT: 'x' }], 'update')).toBe('DELETED_AT')
    expect(engineKeptWriteName(projects, [{ Created_At: 'x' }], 'create')).toBe('Created_At')
    expect(engineKeptWriteName(projects, [{ ID: 1 }], 'create')).toBe('ID')
    // A declared field name is lowercase, so `Created_By` is never the declared one.
    expect(engineKeptWriteName(authored, [{ Created_By: 'x' }], 'update')).toBe('Created_By')
  })

  test('id, and the engine dates whatever type declares them, are refused even when declared', () => {
    const stamped = onTable(['id', 'created_at', 'updated_at', 'deleted_at'])
    expect(engineKeptWriteName(stamped, [{ id: 1 }], 'create')).toBe('id')
    expect(engineKeptWriteName(stamped, [{ created_at: 'x' }], 'create')).toBe('created_at')
    expect(engineKeptWriteName(stamped, [{ deleted_at: 'x' }], 'update')).toBe('deleted_at')
    expect(engineKeptWriteName(stamped, [{ created_at: 'x' }], 'update')).toBe('created_at')
    expect(engineKeptWriteName(stamped, [{ updated_at: 'x' }], 'update')).toBe('updated_at')
  })

  test('a payload naming none of them passes, and an unknown table refuses all seven', () => {
    const unknown: EngineNameScope = { app, tableName: 'missing', writer: 'system' }
    expect(engineKeptWriteName(projects, [{ name: 'a', bonus: 1 }], 'update')).toBe(undefined)
    expect(engineKeptWriteName(unknown, [{ deleted_at: null }], 'update')).toBe('deleted_at')
  })
})

/** Work orders declaring the three engine dates and a second created-at field. */
const workOrders = (loggedOnRead?: readonly string[]) =>
  ({
    name: 'harbour',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'work_orders',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'created_at', type: 'created-at' },
          { id: 3, name: 'updated_at', type: 'updated-at' },
          { id: 4, name: 'deleted_at', type: 'deleted-at' },
          { id: 5, name: 'logged_on', type: 'created-at' },
        ],
        permissions: {
          read: 'authenticated',
          create: 'authenticated',
          update: 'authenticated',
          fields:
            loggedOnRead === undefined
              ? []
              : [{ field: 'logged_on', read: loggedOnRead, write: loggedOnRead }],
        },
      },
    ],
  }) as unknown as App

/** The work orders, written by `writer`. */
const workOrdersScope = (
  writer: EngineNameWriter,
  loggedOnRead?: readonly string[]
): EngineNameScope => ({
  app: workOrders(loggedOnRead),
  tableName: 'work_orders',
  writer,
})

describe('engineKeptWriteName on a declared date the engine stamps', () => {
  test('the three types are the engine-stamped dates, and no authorship type is one', () => {
    expect([...ENGINE_STAMPED_DATE_FIELD_TYPES].sort()).toEqual([
      'created-at',
      'deleted-at',
      'updated-at',
    ])
    expect(ENGINE_STAMPED_DATE_FIELD_TYPES.has('created-by')).toBe(false)
  })

  test('each one is refused on a create and an update, whatever its name and whoever writes', () => {
    for (const writer of [nina, admin, 'system'] as const) {
      for (const name of ['created_at', 'updated_at', 'deleted_at', 'logged_on']) {
        expect(
          engineKeptWriteName(workOrdersScope(writer), [{ title: 'a', [name]: 'x' }], 'create')
        ).toBe(name)
        expect(engineKeptWriteName(workOrdersScope(writer), [{ [name]: null }], 'update')).toBe(
          name
        )
      }
    }
  })

  test('it is judged on every record of a batch, and a write naming none passes', () => {
    expect(
      engineKeptWriteName(
        workOrdersScope(nina),
        [{ title: 'a' }, { title: 'b', deleted_at: 'x' }],
        'create'
      )
    ).toBe('deleted_at')
    expect(engineKeptWriteName(workOrdersScope(nina), [{ title: 'a' }], 'update')).toBe(undefined)
  })

  test('a field of such a type the writer may neither read nor write is left to the field rule', () => {
    // Hidden from a member: never named by this refusal.
    expect(
      engineKeptWriteName(workOrdersScope(nina, ['admin']), [{ logged_on: 'x' }], 'create')
    ).toBe(undefined)
    // An admin may use it, and the system writes as no one: refused.
    expect(
      engineKeptWriteName(workOrdersScope(admin, ['admin']), [{ logged_on: 'x' }], 'update')
    ).toBe('logged_on')
    expect(
      engineKeptWriteName(workOrdersScope('system', ['admin']), [{ logged_on: 'x' }], 'update')
    ).toBe('logged_on')
  })
})

describe('namesEngineColumn', () => {
  test('a payload naming a column the engine keeps, in any letter case, names one', () => {
    expect(namesEngineColumn([{ title: 'a' }, { Created_By: 'x' }])).toBe(true)
    expect(namesEngineColumn([{ title: 'a', budget: 1 }])).toBe(false)
  })
})

describe('undeclaredWriteName', () => {
  test('names the undeclared field only to a caller who knows every field', () => {
    expect(undeclaredWriteName(app, 'suppliers', nina, { name: 'a', citty: 'x' })).toBe('citty')
    expect(undeclaredWriteName(app, 'projects', admin, { bonus: 1 })).toBe('bonus')
    expect(undeclaredWriteName(app, 'projects', nina, { bonus: 1 })).toBeUndefined()
    expect(
      undeclaredWriteName(app, 'suppliers', nina, { name: 'a', updated_at: 'x' })
    ).toBeUndefined()
  })
})

/** Applications each recruiter reads or not; only an admin reads the salary. */
const inbox = {
  name: 'hiring-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'applications',
      readTracking: true,
      fields: [
        { id: 1, name: 'applicant', type: 'single-line-text' },
        { id: 2, name: 'expected_salary', type: 'integer' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [{ field: 'expected_salary', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
} as unknown as App

describe('a write naming the read state of a table tracking reading', () => {
  test('is refused naming the field for a writer who sees every field', () => {
    expect(undeclaredWriteName(inbox, 'applications', admin, { unread: false })).toBe('unread')
  })

  test('is refused as a field she may not write for anyone else', () => {
    expect(
      hiddenWriteNames(inbox, 'applications', nina, { applicant: 'A', unread: false })
    ).toEqual(['unread'])
  })
})
