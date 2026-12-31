/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema, type App } from '@/domain/models/app/app'
import {
  anyoneCanSignUp,
  findRecordExposures,
  strangersOf,
  type RecordExposure,
} from './record-exposure-service'

interface Options {
  readonly auth?: Record<string, unknown> | undefined
  readonly label?: string
  readonly name?: string
  readonly id?: number | undefined
  readonly fields?: readonly Record<string, unknown>[]
  readonly extraTables?: readonly Record<string, unknown>[]
}

const EMAIL = { strategies: [{ type: 'emailAndPassword' }] }

const raw = (permissions: Record<string, unknown> | undefined, options: Options = {}) => ({
  name: 'atelier',
  ...(options.auth === undefined ? { auth: EMAIL } : { auth: options.auth }),
  tables: [
    {
      ...(options.id === undefined && 'id' in options ? {} : { id: options.id ?? 1 }),
      name: options.name ?? 'clients',
      label: 'Client',
      labelPlural: options.label ?? 'Clients',
      fields: options.fields ?? [
        { id: 1, name: 'company', label: 'Company', type: 'single-line-text' },
        { id: 2, name: 'salary', label: 'Salary', type: 'decimal' },
      ],
      ...(permissions === undefined ? {} : { permissions }),
    },
    ...(options.extraTables ?? []),
  ],
})

const app = (permissions: Record<string, unknown> | undefined, options: Options = {}): App =>
  Schema.decodeUnknownSync(AppSchema)(raw(permissions, options))

const exposures = (before: App | undefined, candidate: App, namesAsOf?: unknown) =>
  findRecordExposures({
    before,
    candidate,
    authoredTableIds: new Set((candidate.tables ?? []).flatMap((table) => table.id ?? [])),
    namesAsOf,
  })

/** What the candidate opens since the database last took one of `versions`, the app being `before` now. */
const since = (before: App, candidate: App, ...versions: ReadonlyArray<App['tables']>) =>
  findRecordExposures({
    before,
    candidate,
    authoredTableIds: new Set([1]),
    lastTaken: {
      versions: versions.map((tables) => tables ?? []),
      authoredTableIdsBefore: new Set([1]),
    },
  })

/** A table the clients' rules inherit from. */
const parentTable = (permissions: Record<string, unknown>) => ({
  id: 2,
  name: 'parents',
  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
  permissions,
})

const SEE: readonly RecordExposure[] = [{ table: 'clients', label: 'clients', action: 'see' }]

describe('findRecordExposures', () => {
  test('lists seeing a kind of thing opened to anyone', () => {
    expect(exposures(app({ read: 'authenticated' }), app({ read: 'all' }))).toEqual(SEE)
  })

  test('lists change and delete opened to anyone, never add', () => {
    const before = app({
      read: 'authenticated',
      create: ['admin'],
      update: ['admin'],
      delete: ['admin'],
    })
    const after = app({ read: 'authenticated', create: 'all', update: 'all', delete: 'all' })
    expect(exposures(before, after).map((exposure) => exposure.action)).toEqual([
      'change',
      'delete',
    ])
  })

  test('counts every signed-in person as anyone when anyone can sign up', () => {
    const open = { auth: { ...EMAIL, allowSignUp: true } }
    expect(exposures(app({ read: ['admin'] }, open), app({ read: 'authenticated' }, open))).toEqual(
      SEE
    )
    expect(exposures(app({ read: ['admin'] }), app({ read: 'authenticated' }))).toEqual([])
  })

  test('lists opening sign-up when signed-in people already see records', () => {
    expect(
      exposures(
        app({ read: 'authenticated' }),
        app({ read: 'authenticated' }, { auth: { ...EMAIL, allowSignUp: true } })
      )
    ).toEqual(SEE)
  })

  test('reads sign-up opened on one way in alone', () => {
    const magic = {
      strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink', allowSignUp: true }],
    }
    expect(
      exposures(app({ read: ['admin'] }), app({ read: 'authenticated' }, { auth: magic }))
    ).toEqual(SEE)
  })

  test('counts a role list naming the default role as anyone under open sign-up', () => {
    const open = { auth: { ...EMAIL, allowSignUp: true } }
    expect(exposures(app({ read: ['admin'] }, open), app({ read: ['member'] }, open))).toEqual(SEE)
  })

  test('counts a table with no access rules as open to the people who sign up', () => {
    const open = { auth: { ...EMAIL, allowSignUp: true } }
    expect(
      exposures(
        app({ read: ['admin'], update: ['admin'], delete: ['admin'] }, open),
        app(undefined, open)
      ).map((exposure) => exposure.action)
    ).toEqual(['see', 'change', 'delete'])
  })

  test('counts a guest of the anonymous way in as anyone', () => {
    const guests = {
      roles: [{ name: 'guest', level: 10 }],
      strategies: [{ type: 'emailAndPassword' }, { type: 'anonymous', role: 'guest' }],
    }
    expect(
      exposures(
        app({ read: ['admin'] }, { auth: guests }),
        app({ read: ['guest'] }, { auth: guests })
      )
    ).toEqual(SEE)
  })

  test('judges inherited rules as resolved', () => {
    const open = { read: 'all' }
    const shut = { read: ['admin'] }
    const before = app({ inherit: 'parents' }, { extraTables: [parentTable(shut)] })
    const after = app({ inherit: 'parents' }, { extraTables: [parentTable(open)] })
    const opened = exposures(before, after).filter((exposure) => exposure.table === 'clients')
    expect(opened).toEqual([...SEE])
  })

  test('lists a hidden detail shown to anyone on a kind of thing anyone sees', () => {
    const before = app({ read: 'all', fields: [{ field: 'salary', read: ['admin'] }] })
    const after = app({ read: 'all', fields: [{ field: 'salary', read: 'all' }] })
    expect(exposures(before, after)).toEqual([
      {
        table: 'clients',
        label: 'clients',
        action: 'see',
        field: { name: 'salary', label: 'salary' },
      },
    ])
  })

  test('follows a detail by its name when the numbers in the file change', () => {
    const before = app({ read: 'all', fields: [{ field: 'salary', read: ['admin'] }] })
    const withFields = (fields: readonly Record<string, unknown>[]): App =>
      app({ read: 'all' }, { fields })
    const company = { name: 'company', type: 'single-line-text' }
    const salary = { name: 'salary', type: 'decimal' }
    const named = [{ field: { name: 'salary', label: 'salary' } }]
    for (const fields of [
      [{ id: 1, ...salary }],
      [
        { id: 2, ...company },
        { id: 9, ...salary },
      ],
    ])
      expect(exposures(before, withFields(fields))).toMatchObject(named)
    // The salary goes and another detail comes: nothing the records hold is opened.
    expect(
      exposures(
        before,
        withFields([
          { id: 1, ...company },
          { id: 7, ...salary, name: 'bonus' },
        ])
      )
    ).toEqual([])
  })

  test('follows a table renamed under the id its author wrote', () => {
    const before = app({ read: ['admin'] }, { id: undefined })
    const after = app({ read: 'all' }, { name: 'customers', id: 1 })
    expect(exposures(before, after)).toEqual(SEE)
  })

  test('counts every kind of thing anyone could reach as an opening when there is no app before', () => {
    expect(exposures(undefined, app({ read: 'all' }))).toEqual(SEE)
    expect(exposures(undefined, app({ read: ['admin'] }))).toEqual([])
  })

  test('names the kind of thing as the person knew it, whatever it was renamed since', () => {
    const renamed = app({ read: 'authenticated' }, { label: 'Demo rows' })
    expect(exposures(renamed, app({ read: 'all' }, { label: 'Demo rows' }), raw({}))).toEqual(SEE)
  })

  test('follows a kind of thing by its name when the numbers in the file change', () => {
    const other = parentTable({ read: ['admin'] })
    const before = app({ read: ['admin'] }, { extraTables: [other] })
    const after = app({ read: 'all' }, { id: 2, extraTables: [{ ...other, id: 1 }] })
    expect(exposures(before, after, raw({}, { extraTables: [other] }))).toEqual(SEE)
  })

  test('lists what opens since the database last took the app, each once', () => {
    const closed = { read: 'all', fields: [{ field: 'salary', read: ['admin'] }] }
    const [company, salary] = [
      { id: 1, name: 'company', label: 'Company', type: 'single-line-text' },
      { id: 2, name: 'salary', label: 'Salary', type: 'decimal' },
    ]
    const taken = app(closed)
    const without = app({ read: 'all' }, { fields: [company] })
    const asSalary = [
      {
        table: 'clients',
        label: 'clients',
        action: 'see',
        field: { name: 'salary', label: 'salary' },
      },
    ] as const
    // Taken out by an earlier change; another takes its number or its name.
    const bonus = app({ read: 'all' }, { fields: [company, { ...salary, name: 'bonus' }] })
    const again = app({ read: 'all' }, { fields: [company, { ...salary, id: 9 }] })
    expect(since(without, bonus, taken.tables)).toEqual(asSalary)
    expect(since(without, again, taken.tables)).toEqual(asSalary)
    expect(since(without, bonus, without.tables)).toEqual([])
    // Seen both ways, it is listed once; already open in the app as it is, not at all.
    expect(since(taken, app({ read: 'all' }), taken.tables)).toEqual(asSalary)
    expect(since(bonus, bonus, taken.tables)).toEqual([])
    // Renamed since, it is named as the database holds it.
    const renamed = app(
      { read: 'all', fields: [{ field: 'bonus', read: ['admin'] }] },
      { fields: [company, { ...salary, name: 'bonus' }] }
    )
    expect(since(renamed, bonus, taken.tables)).toEqual(asSalary)
    // Any version the database may have taken is enough, and the detail is listed once.
    expect(since(without, bonus, without.tables, taken.tables, taken.tables)).toEqual(asSalary)
  })

  test('lists a detail the app no longer has, whatever happened to its kind of thing since', () => {
    const [company, salary] = [
      { id: 1, name: 'company', label: 'Company', type: 'single-line-text' },
      { id: 2, name: 'salary', label: 'Salary', type: 'decimal' },
    ]
    const taken = app({ read: ['admin'], fields: [{ field: 'salary', read: ['admin'] }] })
    const without = app({ read: 'all' }, { fields: [company] })
    const bonus = app({ read: 'all' }, { fields: [company, { ...salary, name: 'bonus' }] })
    expect(since(without, bonus, taken.tables)).toEqual([
      {
        table: 'clients',
        label: 'clients',
        action: 'see',
        field: { name: 'salary', label: 'salary' },
      },
    ])
    // One change that does both names the kind of thing alone.
    const closed = app({ read: ['admin'] }, { fields: [company] })
    expect(since(closed, bonus, taken.tables)).toEqual(SEE)
    expect(since(without, without, taken.tables)).toEqual([])
  })

  test('lists nothing when nothing opens or the rule narrows', () => {
    expect(exposures(app({ read: 'all' }), app({ read: 'all' }))).toEqual([])
    expect(exposures(app({ read: 'all' }), app({ read: ['admin'] }))).toEqual([])
  })
  test('lists a kind of thing the change adds only when asked, once and fresh', () => {
    const open = { auth: { ...EMAIL, allowSignUp: true } }
    const growers = {
      id: 9,
      name: 'growers',
      label: 'Grower',
      labelPlural: 'Growers',
      fields: [{ id: 1, name: 'name', label: 'Name', type: 'single-line-text' }],
      permissions: { read: 'authenticated', update: 'authenticated', delete: ['admin'] },
    }
    const before = app({ read: ['admin'] }, open)
    const after = app({ read: ['admin'] }, { ...open, extraTables: [growers] })
    const authoredTableIds = new Set([1, 9])
    expect(findRecordExposures({ before, candidate: after, authoredTableIds })).toEqual([])
    expect(
      findRecordExposures({ before, candidate: after, authoredTableIds, newKinds: true })
    ).toEqual([{ table: 'growers', label: 'growers', action: 'see', fresh: true }])
    const closed = app({ read: ['admin'] }, { extraTables: [growers] })
    expect(
      findRecordExposures({
        before: app({ read: ['admin'] }),
        candidate: closed,
        authoredTableIds,
        newKinds: true,
      })
    ).toEqual([])
  })
})

describe('strangersOf', () => {
  test('is the visitor alone when no way in is open', () => {
    expect(strangersOf(app({}))).toEqual([{ kind: 'visitor' }])
    expect(anyoneCanSignUp(app({}))).toBe(false)
  })

  test('adds the default role when a sign-in provider opens sign-up', () => {
    // Decoding a provider needs the app's env declared; the reading needs its auth block alone.
    const withProvider = {
      ...app({}),
      auth: {
        ...EMAIL,
        defaultRole: 'viewer',
        sso: [{ id: 'okta', type: 'oidc', label: 'Okta', allowSignUp: true }],
      },
    } as unknown as App
    expect(anyoneCanSignUp(withProvider)).toBe(true)
    expect(strangersOf(withProvider)).toEqual([
      { kind: 'visitor' },
      { kind: 'role', role: 'viewer' },
    ])
  })
})
