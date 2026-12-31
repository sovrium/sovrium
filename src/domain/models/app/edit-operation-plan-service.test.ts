/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { readAppParts } from './edit-operation-app-parts-service'
import {
  fitSummary,
  planAddEntities,
  planAddField,
  unknownEntity,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import { ADDED_NUMBER_MAX, ADDED_NUMBER_MIN } from './tables/added-identity-service'

const TEXT = `name: atelier
tables:
  - id: 1
    name: clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
      - { id: 2, name: email, label: Email, type: email }
  - id: 2
    name: invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Paid] }
    permissions:
      read: authenticated
pages:
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource:
          table: invoices
`

const inputOf = (text: string): PlanInput => ({
  text,
  parts: readAppParts(Bun.YAML.parse(text)),
  roles: ['admin', 'member', 'viewer'],
  signIn: true,
})

const INPUT = inputOf(TEXT)

/** The numbers under a list of a document: of its tables, or of the details of one. */
const idsOf = (entries: unknown): readonly number[] =>
  (entries as readonly { readonly id: number }[]).map((entry) => entry.id)

/** A number the operation gave, its range asserted apart by `isGiven`. */
const LARGE = expect.any(Number) as unknown as number

const isGiven = (id: number | undefined): boolean =>
  id !== undefined && id >= ADDED_NUMBER_MIN && id <= ADDED_NUMBER_MAX

/** The app of `text`, on a database holding `columns` by table and having used `usedTableNames`. */
const on = (
  columns: Readonly<Record<string, readonly string[]>>,
  usedTableNames: readonly string[] = [],
  text = TEXT
): PlanInput => ({
  ...inputOf(text),
  stored: {
    kind: 'read',
    relations: new Map(Object.entries(columns)),
    recordedTables: usedTableNames.map((name) => ({ name })),
  },
})

/** The document a write plan would leave. */
const written = (plan: EditPlan): unknown => {
  expect(plan.kind).toBe('write')
  return plan.kind === 'write' ? Bun.YAML.parse(plan.content) : undefined
}

/** The text a write plan would leave. */
const contentOf = (plan: EditPlan) => (plan.kind === 'write' ? plan.content : undefined)

/** The answer a plan gives without writing. */
const answered = (plan: EditPlan) => {
  expect(plan.kind).toBe('answer')
  return plan.kind === 'answer' ? plan.result : undefined
}

describe('fitSummary', () => {
  test('keep a short summary and cut a long one within 500 bytes', () => {
    expect(fitSummary('Added Phone.')).toBe('Added Phone.')
    const cut = fitSummary('é'.repeat(400))
    expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(500)
    expect(cut.endsWith('…')).toBe(true)
  })

  test('cut words from the end only: no word after the first one left out', () => {
    const cut = fitSummary(`${'word '.repeat(95)}${'x'.repeat(30)} end.`)
    expect(cut.endsWith('word …')).toBe(true)
    expect(cut).not.toContain('end.')
  })
})

describe('planAddField', () => {
  test('add a money detail with a number no detail had and a currency', () => {
    const plan = planAddField(INPUT, { entity: 'invoice', name: 'Deposit', kind: 'money' })
    expect(written(plan)).toMatchObject({
      tables: [
        {},
        { fields: [{}, {}, {}, { id: LARGE, name: 'deposit', type: 'currency', currency: 'EUR' }] },
      ],
    })
    const { tables } = written(plan) as { readonly tables: readonly { readonly fields: unknown }[] }
    expect(isGiven(idsOf(tables[1]?.fields)[3])).toBe(true)
    expect(plan.kind === 'write' && plan.summary).toBe('Added Deposit (money) to Invoices.')
  })

  test('a yes-no starts at no, on a kind of thing already there and on a new one', () => {
    const refused = { name: 'refused', type: 'checkbox', default: false }
    const added = planAddField(INPUT, { entity: 'Clients', name: 'Refused', kind: 'yes-no' })
    expect(written(added)).toMatchObject({ tables: [{ fields: [{}, {}, refused] }, {}] })
    const made = planAddEntities(INPUT, {
      entities: [{ name: 'Calls', fields: [{ name: 'Refused', kind: 'yes-no' }] }],
    })
    expect(written(made)).toMatchObject({ tables: [{}, {}, { fields: [refused] }] })
  })

  test('link to another kind of thing as many-to-one', () => {
    const plan = planAddField(INPUT, {
      entity: 'Invoices',
      name: 'Client',
      kind: 'link',
      linksTo: 'clients',
    })
    expect(written(plan)).toMatchObject({
      tables: [
        {},
        {
          fields: [
            {},
            {},
            {},
            { type: 'relationship', relatedTable: 'clients', relationType: 'many-to-one' },
          ],
        },
      ],
    })
  })

  test('answer done with nothing changed for the same detail, refuse another kind', () => {
    expect(
      answered(planAddField(INPUT, { entity: 'Clients', name: 'Email', kind: 'email' }))
    ).toMatchObject({
      status: 'done',
      changed: [],
    })
    expect(
      answered(planAddField(INPUT, { entity: 'Invoices', name: 'Amount', kind: 'number' }))
    ).toMatchObject({
      status: 'refused',
      reason: 'already-exists',
    })
  })

  test('answer a link to a kind of thing nothing resembles with the same detail as text', () => {
    const result = answered(
      planAddField(INPUT, {
        entity: 'Invoices',
        name: 'Sound engineer',
        kind: 'link',
        linksTo: 'Engineers',
      })
    )
    expect(result).toMatchObject({ status: 'refused', reason: 'unknown-name' })
    expect(result?.summary).toBe(
      'This app has no "Engineers". It has Clients and Invoices: call again with one if it is the same thing. A new kind of thing is added with add_entities, only when one was asked for. Nothing was changed. To record Sound engineer as text instead, call add_field, as in {"entity":"Invoices","name":"Sound engineer","kind":"text"}.'
    )
  })

  test('keep the nearest names, with no text call, for a link to a near name', () => {
    const result = answered(
      planAddField(INPUT, { entity: 'Invoices', name: 'Customer', kind: 'link', linksTo: 'Clents' })
    )
    expect(result).toMatchObject({ reason: 'unknown-name', suggestions: ['Clients'] })
    expect(result?.summary).not.toContain('add_field')
  })

  test('refuse an entity the app does not have, with the nearest name', () => {
    expect(
      answered(planAddField(INPUT, { entity: 'Invoces', name: 'X', kind: 'text' }))
    ).toMatchObject({
      reason: 'unknown-name',
      suggestions: ['Invoices'],
    })
  })
})

describe('a detail named for a password', () => {
  test('is stored write-only and the answer says so; a passport number is not', () => {
    const plan = planAddEntities(INPUT, {
      entities: [
        {
          name: 'Suppliers',
          fields: [
            { name: 'Portal password', kind: 'text' },
            { name: 'Passport number', kind: 'text' },
          ],
        },
      ],
    })
    expect(written(plan)).toMatchObject({
      tables: [{}, {}, { fields: [{ label: 'Portal password', writeOnly: true }, {}] }],
    })
    const app = written(plan) as { tables: { fields: Record<string, unknown>[] }[] }
    expect(app.tables[2]?.fields[1]).not.toHaveProperty('writeOnly')
    expect(plan.kind === 'write' ? plan.summary : '').toMatch(/never shown back/)
  })

  test('added alone with add_field, the same', () => {
    const plan = planAddField(INPUT, { entity: 'Clients', name: 'Mot de passe', kind: 'text' })
    expect(written(plan)).toMatchObject({
      tables: [{ fields: [{}, {}, { writeOnly: true }] }, {}],
    })
    expect(plan.kind === 'write' ? plan.summary : '').toMatch(/never shown back/)
  })
})

describe('planAddField, on the numbers and names of what it adds', () => {
  const note = { entity: 'Clients', name: 'Note', kind: 'text' as const }

  test('the same call on the same file gives the same text twice', () => {
    const once = contentOf(planAddField(INPUT, note))
    expect(once).toBeDefined()
    expect(contentOf(planAddField(inputOf(TEXT), note))).toBe(once)
  })

  test('a name the database still holds gets a suffix, the label staying what was said', () => {
    const plan = planAddField(on({ clients: ['company', 'email', 'note'] }), note)
    expect(written(plan)).toMatchObject({
      tables: [{ fields: [{}, {}, { id: LARGE, name: 'note_2', label: 'Note' }] }, {}],
    })
    expect(plan.kind === 'write' && plan.summary).toBe('Added Note (text) to Clients.')
  })

  test('the same app laid out another way gets the same number', () => {
    const inJson = JSON.stringify(Bun.YAML.parse(TEXT), undefined, 2)
    expect(written(planAddField(inputOf(inJson), note))).toEqual(
      written(planAddField(inputOf(TEXT), note))
    )
  })

  test('two calls one after the other never give the same number', () => {
    const first = contentOf(planAddField(INPUT, note)) ?? ''
    const second = written(planAddField(inputOf(first), { ...note, name: 'Phone' })) as {
      readonly tables: readonly { readonly fields: readonly { readonly id: number }[] }[]
    }
    const ids = second.tables[0]?.fields.map((field) => field.id) ?? []
    expect(new Set(ids).size).toBe(4)
  })
})

describe('planAddEntities', () => {
  test('a name the app ever used gets a suffix, and a link in the same call follows it', () => {
    const plan = planAddEntities(on({}, ['clients', 'projects']), {
      entities: [
        { name: 'Projects' },
        { name: 'Tasks', fields: [{ name: 'Project', kind: 'link', linksTo: 'Projects' }] },
      ],
    })
    expect(written(plan)).toMatchObject({
      tables: [
        {},
        {},
        { name: 'projects_2', label: 'Project', labelPlural: 'Projects' },
        { name: 'tasks', fields: [{ relatedTable: 'projects_2' }] },
      ],
    })
  })

  test('add linked kinds of thing with default access and a first field when none is given', () => {
    const plan = planAddEntities(INPUT, {
      entities: [
        { name: 'Projects', fields: [{ name: 'Client', kind: 'link', linksTo: 'Clients' }] },
        { name: 'Notes' },
      ],
    })
    expect(written(plan)).toMatchObject({
      tables: [
        {},
        {},
        {
          id: LARGE,
          name: 'projects',
          label: 'Project',
          labelPlural: 'Projects',
          fields: [{ id: 1, relatedTable: 'clients' }],
        },
        {
          id: LARGE,
          name: 'notes',
          fields: [{ id: 1, name: 'name', required: true }],
          permissions: { delete: ['admin'] },
        },
      ],
    })
    const [, , projects, notes] = idsOf((written(plan) as { readonly tables: unknown }).tables)
    expect(isGiven(projects) && isGiven(notes)).toBe(true)
    expect(notes).not.toBe(projects)
  })

  test('refuse a kind of thing the app already tracks and a link to nothing', () => {
    expect(answered(planAddEntities(INPUT, { entities: [{ name: 'Client' }] }))).toMatchObject({
      reason: 'already-exists',
    })
    expect(
      answered(
        planAddEntities(INPUT, {
          entities: [
            { name: 'Payments', fields: [{ name: 'Invoice', kind: 'link', linksTo: 'Invoics' }] },
          ],
        })
      )
    ).toMatchObject({ reason: 'unknown-name', suggestions: ['Invoices'] })
  })

  test('answer a kind of thing the app has, sent as new, with the add_field call for it', () => {
    const together = answered(
      planAddEntities(INPUT, {
        entities: [
          { name: 'Payments' },
          { name: 'Invoices', fields: [{ name: 'Paid by', kind: 'link', linksTo: 'Payments' }] },
        ],
      })
    )
    expect(together).toMatchObject({ status: 'refused', reason: 'already-exists' })
    expect(together?.summary).toBe(
      'This app already has Invoices, so nothing was changed. Call add_entities again without it, then add its details with add_field, as in {"entity":"Invoices","name":"Paid by","kind":"link","linksTo":"Payments"}.'
    )
    expect(
      answered(
        planAddEntities(INPUT, {
          entities: [{ name: 'Client', fields: [{ name: 'Phone', kind: 'text' }] }],
        })
      )?.summary
    ).toBe(
      'This app already has Clients, so nothing was changed. To add details to it, call add_field, as in {"entity":"Clients","name":"Phone","kind":"text"}.'
    )
    expect(answered(planAddEntities(INPUT, { entities: [{ name: 'Client' }] }))?.summary).toBe(
      'This app already has Clients, so nothing was changed. To add details to it, call add_field.'
    )
  })

  test('start a kind of thing sent with an empty list of details with a required name', () => {
    expect(
      written(planAddEntities(INPUT, { entities: [{ name: 'Rooms', fields: [] }] }))
    ).toMatchObject({
      tables: [
        {},
        {},
        { name: 'rooms', fields: [{ name: 'name', type: 'single-line-text', required: true }] },
      ],
    })
  })
})

describe('a person detail in an app nobody signs in to', () => {
  const NO_SIGN_IN = { ...INPUT, signIn: false }

  test('add_field writes it as text and says why, and the same call again changes nothing', () => {
    const plan = planAddField(NO_SIGN_IN, { entity: 'Invoices', name: 'Engineer', kind: 'person' })
    expect(written(plan)).toMatchObject({
      tables: [{}, { fields: [{}, {}, {}, { name: 'engineer', type: 'single-line-text' }] }],
    })
    expect(plan.kind === 'write' ? plan.summary : '').toBe(
      'Added Engineer to Invoices as a text detail: nobody signs in to this app, so there are no people in it to pick from.'
    )
    const again = planAddField(
      { ...inputOf(plan.kind === 'write' ? plan.content : ''), signIn: false },
      { entity: 'Invoices', name: 'Engineer', kind: 'person' }
    )
    expect(answered(again)).toMatchObject({ status: 'done', changed: [] })
  })

  test('add_entities writes each one as text and names them', () => {
    const plan = planAddEntities(NO_SIGN_IN, {
      entities: [
        {
          name: 'Sessions',
          fields: [
            { name: 'Title', kind: 'text' },
            { name: 'Engineer', kind: 'person' },
            { name: 'Producer', kind: 'person' },
          ],
        },
      ],
    })
    const sessions = (written(plan) as { tables: { fields: { type: string }[] }[] }).tables[2]
    expect(sessions?.fields.map((field) => field.type)).toEqual([
      'single-line-text',
      'single-line-text',
      'single-line-text',
    ])
    expect(plan.kind === 'write' ? plan.summary : '').toContain(
      'Added Engineer and Producer to Sessions as text details: nobody signs in to this app'
    )
  })

  test('with sign-in, a person detail stays a person', () => {
    const plan = planAddField(INPUT, { entity: 'Invoices', name: 'Engineer', kind: 'person' })
    expect(written(plan)).toMatchObject({
      tables: [{}, { fields: [{}, {}, {}, { name: 'engineer', type: 'user' }] }],
    })
  })
})

describe('a new kind of thing in an app nobody signs in to', () => {
  test('carries no access rule and hands over the page for signed-in people that shows it', () => {
    const plan = planAddEntities({ ...INPUT, signIn: false }, { entities: [{ name: 'Rooms' }] })
    const rooms = (written(plan) as { tables: Record<string, unknown>[] }).tables[2]
    expect(rooms?.['name']).toBe('rooms')
    expect(rooms).not.toHaveProperty('permissions')
    expect(plan.kind === 'write' ? plan.summary : '').toBe(
      'Added Rooms. Nobody signs in to this app yet, so no page shows Rooms. To show them to signed-in people, call add_page, as in {"pattern":"list","entity":"Rooms","who":"signed-in"}; it turns sign-in on.'
    )
  })

  test('refuses a kind of thing for the accounts people sign in with, naming the page call', () => {
    const plan = planAddEntities(
      { ...INPUT, signIn: false },
      { entities: [{ name: 'Users' }, { name: 'Rooms' }] }
    )
    expect(plan.kind).toBe('answer')
    const result = plan.kind === 'answer' ? plan.result : undefined
    expect(result).toMatchObject({ status: 'refused', reason: 'already-exists' })
    expect(result?.summary).toContain('built into the app')
    expect(result?.summary).toContain('add_page')
  })
})

describe('a detail asked as required on a kind of thing already there', () => {
  test('is added optional, the answer saying why and when it can be required', () => {
    const plan = planAddField(INPUT, {
      entity: 'Invoices',
      name: 'Purchase order',
      kind: 'text',
      required: true,
    })
    const invoices = (written(plan) as { tables: { fields: Record<string, unknown>[] }[] })
      .tables[1]
    expect(invoices?.fields[3]).toMatchObject({ name: 'purchase_order' })
    expect(invoices?.fields[3]).not.toHaveProperty('required')
    expect(plan.kind === 'write' ? plan.summary : '').toBe(
      'Added Purchase order (text) to Invoices. It is optional: invoices already recorded have none, and the app would not start with it required. It can be made required once every invoice has one.'
    )
  })

  test('a kind the app fills by itself is added without a word about being optional', () => {
    const plan = planAddField(INPUT, {
      entity: 'Invoices',
      name: 'Added on',
      kind: 'added-on',
      required: true,
    })
    expect(plan.kind === 'write' ? plan.summary : '').toBe('Added Added on (added-on) to Invoices.')
  })
})

const answerOf = (plan: ReturnType<typeof unknownEntity>): string =>
  plan.kind === 'answer' ? plan.result.summary : ''

describe('unknownEntity', () => {
  test('names the kinds of thing the app has and add_entities, without a call to copy', () => {
    const summary = answerOf(unknownEntity(INPUT.parts, 'Affaires', []))
    expect(summary).toContain('It has Clients and Invoices')
    expect(summary).toContain('add_entities')
    expect(summary).not.toMatch(/add_entities\s*\{/)
  })

  test('hands the ready add_entities call only when asked to, for a page of it', () => {
    expect(answerOf(unknownEntity(INPUT.parts, 'Suppliers', [], { withAddCall: true }))).toContain(
      'add_entities {"entities":[{"name":"Suppliers"}]}'
    )
  })

  test('never hands add_entities for a name of the people who sign in', () => {
    for (const said of ['anyone', 'signed-in', 'Login'])
      expect(
        answerOf(unknownEntity(INPUT.parts, said, [], { withAddCall: true })),
        said
      ).not.toMatch(/add_entities\s*\{/)
  })
})

describe("planAddField: a record's own dates and the forms that ask its details", () => {
  const ASKED = `name: atelier
tables:
  - id: 1
    name: clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
forms:
  - id: 1
    name: new-client
    title: New client
    path: /new-client
    submitTo: { table: clients }
    fields:
      - { kind: table-field, column: company }
pages:
  - name: client
    path: /clients/:id
    components:
      - type: form
        dataSource: { table: clients, mode: single, param: id }
        action: { type: crud, operation: update, table: clients }
        fields: [{ field: company }]
`

  /** What the form and the form on the page ask once `name` is added, in an app that decodes. */
  const askedAfter = (name: string, kind: 'date' | 'date-and-time' | 'added-on') => {
    const input = { ...inputOf(ASKED), signIn: false }
    const plan = planAddField(input, { entity: 'Clients', name, kind, required: true })
    const app = written(plan)
    expect(decodeAppConfigObject(app)).toMatchObject({ valid: true })
    const { forms, pages, tables } = app as {
      readonly tables: readonly { readonly fields: readonly { readonly name: string }[] }[]
      readonly forms: readonly { readonly fields: readonly { readonly column: string }[] }[]
      readonly pages: readonly {
        readonly components: readonly { readonly fields: readonly { readonly field: string }[] }[]
      }[]
    }
    return {
      stored: tables[0]?.fields.at(-1)?.name,
      form: forms[0]?.fields.map(({ column }) => column),
      pageForm: pages[0]?.components[0]?.fields.map(({ field }) => field),
      summary: plan.kind === 'write' ? plan.summary : '',
    }
  }

  test.each([
    ['Created at', 'created_at'],
    ['Updated at', 'updated_at'],
    ['Deleted at', 'deleted_at'],
  ])('%s is added, and no form asks for it', (name, stored) => {
    const after = askedAfter(name, 'date-and-time')
    expect(after).toMatchObject({ stored, form: ['company'], pageForm: ['company'] })
    expect(after.summary).toBe(`Added ${name} (date-and-time) to Clients.`)
  })

  test('a date of the engine under another name is not asked either', () => {
    expect(askedAfter('Arrived', 'added-on')).toMatchObject({
      form: ['company'],
      pageForm: ['company'],
    })
  })

  test('an ordinary date is asked in both', () => {
    const after = askedAfter('Birthday', 'date')
    expect(after).toMatchObject({
      form: ['company', 'birthday'],
      pageForm: ['company', 'birthday'],
    })
    expect(after.summary).toContain('It is optional')
  })
})
