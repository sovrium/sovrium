/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  evaluateRecordAgainstPredicate,
  projectWhenToFilter,
  type CurrentUserContext,
} from '@/domain/models/app/tables/row-level-evaluator-service'
import { withHeldFields } from '@/domain/models/app/tables/row-rule-held-fields-service'
import {
  PROTOTYPE_BOARD_ATTRIBUTE,
  STORE_RUNTIME,
  prototypeBoardOf,
  recordPlaceholderOf,
} from './claude-design-canvas-app'

const INPUT: Parameters<typeof prototypeBoardOf>[0] = {
  appName: 'harbour',
  routes: [
    { name: 'fleet', path: '/fleet' },
    { name: 'vessel', path: '/vessels/:id' },
  ],
  views: [
    {
      view: { page: 'fleet', path: '/fleet' },
      tree: { format: 'sovrium.design-system.page-tree', version: 1, page: 'fleet', nodes: [] },
      body: '<p>Fleet</p>',
    },
    {
      view: { page: 'vessel', path: '/vessels/:id', table: 'vessels', param: 'id' },
      tree: { format: 'sovrium.design-system.page-tree', version: 1, page: 'vessel', nodes: [] },
      body: `<h1>${recordPlaceholderOf('name')}</h1>`,
    },
  ],
  store: {
    tables: { vessels: [{ id: 1, name: 'Kestrel' }] },
    viewers: {},
    views: [],
  },
  roles: ['admin', 'skipper'],
  catalog: { routes: [], boards: [], defaultRecords: {} },
  width: 1280,
  height: 900,
}

const board = prototypeBoardOf(INPUT)

describe('prototypeBoardOf', () => {
  test('holds every view, the first page without a record shown, and a bar with Reset', () => {
    expect(board).toContain(`${PROTOTYPE_BOARD_ATTRIBUTE}=""`)
    expect(board).toContain('<div data-dc-view="fleet">')
    expect(board).toContain('<div data-dc-view="vessel" hidden>')
    expect(board).toContain('data-dc-reset')
    expect(board).toContain('data-sovrium-href="/fleet"')
    expect(board).not.toContain('data-sovrium-href="/vessels/:id"')
  })

  test('is played as a role its Tweak names, and reaches no network', () => {
    expect(board).toContain(
      '"role":{"editor":"enum","options":["admin","skipper"],"default":"admin"}'
    )
    expect(board).toContain('img-src')
    expect(board).toContain("connect-src 'none'")
  })
})

describe('STORE_RUNTIME', () => {
  test('is one function expression a board script can hold', () => {
    const parsed: unknown = new Function(`return (${STORE_RUNTIME})`)()
    expect(typeof parsed).toBe('function')
    expect(STORE_RUNTIME.includes('</script')).toBe(false)
    expect(STORE_RUNTIME.includes('{{')).toBe(false)
  })
})

/** The address a fresh store fills for a record. */
const hrefOf = (template: string, record: Readonly<Record<string, unknown>>): unknown => {
  const make = new Function(`return (${STORE_RUNTIME})`)() as (
    spec: unknown,
    doc: unknown,
    props: unknown
  ) => { readonly hrefOf: (template: string, record: unknown) => unknown }
  return make({}, {}, {}).hrefOf(template, record)
}

/** A fresh store over a spec, played with the board's props. */
const storeOf = (spec: unknown, props: unknown) =>
  (
    new Function(`return (${STORE_RUNTIME})`)() as (
      spec: unknown,
      doc: unknown,
      props: unknown
    ) => {
      readonly text: (text: string) => string
      readonly landing: (fallback: string) => string
    }
  )(spec, {}, props)

describe('a board of an app written in several languages', () => {
  const language = { codes: ['en', 'fr'], default: 'en', texts: { fr: { Welcome: 'Bienvenue' } } }
  const bilingual = prototypeBoardOf({
    ...INPUT,
    store: { ...INPUT.store, language },
  })

  test('declares a language Tweak of every code, the default first chosen', () => {
    expect(bilingual).toContain('"language":{"editor":"enum","options":["en","fr"],"default":"en"}')
    expect(board).not.toContain('"language":')
  })

  test('reads a default-language text as the played language writes it, spacing kept', () => {
    expect(storeOf({ language }, { language: 'fr' }).text(' Welcome ')).toBe(' Bienvenue ')
    expect(storeOf({ language }, { language: 'en' }).text('Welcome')).toBe('Welcome')
    expect(storeOf({ language }, { language: 'de' }).text('Welcome')).toBe('Welcome')
    expect(storeOf({ language }, { language: 'fr' }).text('Other')).toBe('Other')
  })
})

describe("the store's landing", () => {
  test("is the played role's landing page, else the form's own", () => {
    const landings = { admin: '/desk', member: '/welcome' }
    expect(storeOf({ landings }, { role: 'member' }).landing('/arrive')).toBe('/welcome')
    expect(storeOf({ landings }, { role: 'viewer' }).landing('/arrive')).toBe('/arrive')
  })
})

describe("the store's hrefOf", () => {
  test("fills a record's fields into an app address", () => {
    expect(hrefOf('/vessels/$record.id', { id: 7 })).toBe('/vessels/7')
    expect(hrefOf('?tab=$record.name', { name: 'log' })).toBe('?tab=log')
  })

  test('refuses an address a typed value makes a script or another site', () => {
    expect(hrefOf('$record.website', { website: 'javascript:alert(1)' })).toBeNull()
    expect(hrefOf('$record.website', { website: 'https://example.com' })).toBeNull()
    expect(hrefOf('$record.website', {})).toBeNull()
  })
})

describe('prototypeBoardOf ids', () => {
  test("scopes each view's ids, and every reference to one, to its view", () => {
    const form =
      '<label for="field-name">Name</label><input id="field-name" aria-describedby="hint">'
    const drawn = prototypeBoardOf({
      appName: 'harbour',
      routes: [],
      views: ['listing', 'register'].map((page) => ({
        view: { page, path: `/${page}` },
        tree: { format: 'sovrium.design-system.page-tree', version: 1, page, nodes: [] },
        body: form,
      })),
      store: { tables: {}, viewers: {}, views: [] },
      roles: ['admin'],
      catalog: { routes: [], boards: [], defaultRecords: {} },
      width: 1280,
      height: 900,
    })
    expect(drawn).toContain('<label for="listing--field-name">')
    expect(drawn).toContain('id="register--field-name"')
    expect(drawn).toContain('aria-describedby="register--hint"')
    expect(drawn).not.toContain('"field-name"')
  })
})

type Row = Readonly<Record<string, unknown>>

/** The rows a fresh store hands a grid of `table`, played as `role`. */
const rowsPlayedAs = (
  rows: readonly Row[],
  reads: Readonly<Record<string, unknown>>,
  role = 'skipper'
): readonly Row[] | null => {
  const make = new Function(`return (${STORE_RUNTIME})`)() as (
    spec: unknown,
    doc: unknown,
    props: unknown
  ) => { readonly rows: (table: string) => readonly Row[] | null }
  return make(
    { tables: { vessels: rows }, reads: { [role]: { vessels: reads } } },
    {},
    { role }
  ).rows('vessels')
}

const SKIPPER: CurrentUserContext = {
  userId: 'u-bruno',
  email: 'bruno@harbour.example',
  role: 'skipper',
  isUnrestricted: false,
  assignments: new Map(),
  heldFields: new Map(),
}

const VESSELS: readonly Row[] = [
  { id: 1, name: 'Kestrel', skipper: 'u-ada', berth: 4, status: 'Adrift', docked: true },
  { id: 2, name: 'Marlow', skipper: 'u-bruno', berth: '7', status: 'Moored', docked: false },
  { id: 3, name: 'Pilot', skipper: null, berth: 12.5, status: '', docked: true },
  { id: '4', name: 'Orbit', status: 'Moored' },
]

describe("the store's rows, played as a role", () => {
  test('a table the role reads no row of hands none, seeded or not', () => {
    expect(rowsPlayedAs(VESSELS, { rows: 'none', hidden: [] })).toEqual([])
    expect(rowsPlayedAs(VESSELS, { rows: 'all', hidden: [] }, 'admin')).toHaveLength(4)
  })

  test('a field the role may not read is left out of every row', () => {
    const rows =
      rowsPlayedAs(VESSELS, { rows: 'all', hidden: ['skipper', 'berth', 'docked'] }) ?? []
    expect(rows.map((row) => Object.keys(row).sort())).toEqual([
      ['id', 'name', 'status'],
      ['id', 'name', 'status'],
      ['id', 'name', 'status'],
      ['id', 'name', 'status'],
    ])
  })

  // The board compares a row with the rule the server resolved for the played
  // account; for each rule, it admits exactly the rows the server admits.
  const RULES = [
    { field: 'skipper', operator: 'eq', value: '$currentUser.id' },
    { field: 'skipper', operator: 'neq', value: '$currentUser.id' },
    { field: 'status', operator: 'in', value: ['Moored', 'Adrift'] },
    { field: 'berth', operator: 'eq', value: '7' },
    { field: 'berth', operator: 'eq', value: '12.50' },
    { field: 'berth', operator: 'eq', value: 4 },
    { field: 'skipper', operator: 'eq', value: '$currentUser.email' },
    {
      logic: 'or',
      conditions: [
        { field: 'skipper', operator: 'eq', value: '$currentUser.id' },
        { field: 'status', operator: 'eq', value: 'Adrift' },
      ],
    },
    {
      conditions: [
        { field: 'status', operator: 'eq', value: 'Moored' },
        { field: 'skipper', operator: 'neq', value: 'u-ada' },
      ],
    },
    // A numeric id and the same id written as text, either way round.
    { field: 'id', operator: 'eq', value: '2' },
    { field: 'id', operator: 'eq', value: 4 },
    { field: 'id', operator: 'in', value: ['1', '4'] },
    { field: 'berth', operator: 'in', value: [4, 7] },
    // An empty value, and a field a row does not have, satisfy no operator.
    { field: 'status', operator: 'eq', value: '' },
    { field: 'status', operator: 'neq', value: '' },
    { field: 'docked', operator: 'neq', value: 'true' },
    { field: 'docked', operator: 'eq', value: true },
    { field: 'skipper', operator: 'eq', value: '$currentUser.role' },
    { field: 'skipper', operator: 'in', value: [] },
    // A value the reader does not have, and a lookup the board never follows, admit nothing.
    { field: 'skipper', operator: 'eq', value: '$currentUser.activeAssignment' },
    { field: 'skipper', operator: 'contains', value: 'u-bruno' },
    // Groups inside groups, an unresolvable branch closing only its own branch.
    {
      logic: 'or',
      conditions: [
        { field: 'skipper', operator: 'contains', value: 'u-bruno' },
        {
          conditions: [
            { field: 'docked', operator: 'eq', value: true },
            { logic: 'or', conditions: [{ field: 'berth', operator: 'eq', value: '12.50' }] },
          ],
        },
      ],
    },
  ] as const

  for (const rule of RULES) {
    test(`admits the rows the server admits under ${JSON.stringify(rule)}`, () => {
      const when = rule as Parameters<typeof evaluateRecordAgainstPredicate>[1]
      const server = VESSELS.filter((row) => evaluateRecordAgainstPredicate(row, when, SKIPPER))
      const resolved = projectWhenToFilter(when, SKIPPER)
      const played =
        resolved === undefined
          ? rowsPlayedAs(VESSELS, { rows: 'none', hidden: [] })
          : rowsPlayedAs(VESSELS, { rows: resolved, hidden: [] })
      expect((played ?? []).map((row) => row['id'])).toEqual(server.map((row) => row['id']))
    })
  }
})

describe("the store's rows under a rule on a field holding several people", () => {
  const CREWS: readonly Row[] = [
    { id: 1, crew: ['u-ada', 'u-bruno'] },
    { id: 2, crew: ['u-ada'] },
    { id: 3, crew: [] },
    { id: 4, crew: null },
  ]
  const onCrews = withHeldFields(
    SKIPPER,
    { fields: [{ name: 'crew', type: 'user', allowMultiple: true }] },
    {}
  )

  test.each([
    ['eq', [1]],
    ['neq', [2]],
  ] as const)('%s admits the rows the server admits', (operator, kept) => {
    const when = { field: 'crew', operator, value: '$currentUser.id' } as const
    const rows = projectWhenToFilter(when, onCrews)
    const played = rowsPlayedAs(CREWS, { rows: rows ?? 'none', hidden: [] }) ?? []
    expect(played.map((row) => row['id'])).toEqual([...kept])
    const server = CREWS.filter((row) => evaluateRecordAgainstPredicate(row, when, onCrews))
    expect(server.map((row) => row['id'])).toEqual([...kept])
  })
})

describe("the store's rows under a rule on a worked out field", () => {
  const VISITS: readonly Row[] = [
    { id: 1, held_on: '2026-03-01', paid: 'true' },
    { id: 2, held_on: '2026-03-02', paid: 'FALSE' },
    { id: 3, held_on: null, paid: null },
  ]
  const onVisits = withHeldFields(
    SKIPPER,
    {
      fields: [
        { name: 'held_on', type: 'formula', formula: 'day', resultType: 'date' },
        { name: 'paid', type: 'formula', formula: 'settled' },
      ],
    },
    {}
  )

  test.each([
    { field: 'held_on', operator: 'eq', value: '2026-3-1', kept: [1] },
    { field: 'held_on', operator: 'neq', value: '2026-03-01', kept: [2] },
    { field: 'paid', operator: 'eq', value: true, kept: [1] },
    { field: 'paid', operator: 'neq', value: true, kept: [2] },
  ] as const)('$field $operator $value admits the rows the server admits', ({ kept, ...when }) => {
    const rows = projectWhenToFilter(when, onVisits)
    const played = rowsPlayedAs(VISITS, { rows: rows ?? 'none', hidden: [] }) ?? []
    expect(played.map((row) => row['id'])).toEqual([...kept])
    const server = VISITS.filter((row) => evaluateRecordAgainstPredicate(row, when, onVisits))
    expect(server.map((row) => row['id'])).toEqual([...kept])
  })
})

/** The store `may` answers, for a store built with `writes` and played as `role`. */
const mayPlayedAs = (writes: unknown, role: string) => {
  const make = new Function(`return (${STORE_RUNTIME})`)() as (
    spec: unknown,
    doc: unknown,
    props: unknown
  ) => { readonly may: (action: { table: string; operation: string }) => boolean }
  const { may } = make({ tables: {}, writes }, {}, { role })
  return (table: string, operation: string) => may({ table, operation })
}

describe("the store's may", () => {
  const writes = {
    admin: { vessels: { create: true, update: true, delete: true, toggle: true } },
    skipper: { vessels: { create: true, update: false, delete: false, toggle: false } },
  }

  test('a role writes what the write gates answered for it', () => {
    expect(mayPlayedAs(writes, 'admin')('vessels', 'delete')).toBe(true)
    expect(mayPlayedAs(writes, 'skipper')('vessels', 'create')).toBe(true)
    expect(mayPlayedAs(writes, 'skipper')('vessels', 'update')).toBe(false)
  })

  test('a role, a table or an operation the gates did not answer for writes nothing', () => {
    expect(mayPlayedAs(writes, 'stowaway')('vessels', 'create')).toBe(false)
    expect(mayPlayedAs(writes, 'admin')('berths', 'create')).toBe(false)
    expect(mayPlayedAs(writes, 'admin')('vessels', 'archive')).toBe(false)
  })

  test('a store with no write gates (an app without auth) writes everything', () => {
    expect(mayPlayedAs(undefined, 'admin')('vessels', 'delete')).toBe(true)
  })
})
