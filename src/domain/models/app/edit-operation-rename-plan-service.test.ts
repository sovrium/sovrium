/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { planRenameLabel } from './edit-operation-rename-plan-service'
import type { EditPlan, PlanInput } from './edit-operation-plan-service'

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

/** The document a write plan would leave. */
const written = (plan: EditPlan): unknown => {
  expect(plan.kind).toBe('write')
  return plan.kind === 'write' ? Bun.YAML.parse(plan.content) : undefined
}

/** The answer a plan gives without writing. */
const answered = (plan: EditPlan) => {
  expect(plan.kind).toBe('answer')
  return plan.kind === 'answer' ? plan.result : undefined
}

describe('planRenameLabel', () => {
  test('rename a kind of thing by its labels, the stored name kept', () => {
    expect(written(planRenameLabel(INPUT, { from: 'Clients', to: 'Customers' }))).toMatchObject({
      tables: [{ name: 'clients', label: 'Customer', labelPlural: 'Customers' }, {}],
    })
  })

  test('refuse renaming a kind of thing for the accounts of people who sign in', () => {
    for (const to of ['Users', 'Comptes utilisateurs'])
      expect(answered(planRenameLabel(INPUT, { from: 'Clients', to }))).toMatchObject({
        status: 'refused',
        reason: 'already-exists',
      })
    expect(written(planRenameLabel(INPUT, { from: 'Clients', to: 'Members' }))).toMatchObject({
      tables: [{ labelPlural: 'Members' }, {}],
    })
  })

  test('rename a detail inside the kind of thing named', () => {
    expect(
      written(planRenameLabel(INPUT, { from: 'Status', to: 'Stage', in: 'Invoices' }))
    ).toMatchObject({
      tables: [{}, { fields: [{}, {}, { name: 'status', label: 'Stage' }] }],
    })
  })

  test('refuse a name two kinds of thing share until told which', () => {
    const shared = inputOf(
      TEXT.replace('name: company, label: Company', 'name: status, label: Status')
    )
    expect(answered(planRenameLabel(shared, { from: 'Status', to: 'Stage' }))).toMatchObject({
      reason: 'ambiguous-name',
    })
  })
})

describe('rename_label reaches the page headings', () => {
  const HEADINGS = TEXT.replace(
    '          table: invoices\n',
    '          table: invoices\n        columns:\n' +
      '          - { field: amount, label: Amount }\n' +
      '          - { field: status, label: Where it stands }\n'
  )

  test('a heading that repeats the old label follows it', () => {
    const plan = planRenameLabel(inputOf(HEADINGS), { from: 'Amount', to: 'Price' })
    expect(written(plan)).toMatchObject({
      pages: [{ components: [{ columns: [{ field: 'amount', label: 'Price' }, {}] }] }],
    })
  })

  test('a heading the owner worded is kept', () => {
    const plan = planRenameLabel(inputOf(HEADINGS), { from: 'Status', to: 'Stage' })
    expect(written(plan)).toMatchObject({
      pages: [{ components: [{ columns: [{}, { label: 'Where it stands' }] }] }],
    })
  })
})

describe('rename_label in an app that names things by translation keys', () => {
  test('a heading written with the same key as the detail follows it', () => {
    const keyed = inputOf(
      TEXT.replace('label: Amount', "label: '$t:amount'").replace(
        '          table: invoices\n',
        '          table: invoices\n        columns:\n' +
          "          - { field: amount, label: '$t:amount' }\n"
      ) + 'languages: { default: en, translations: { en: { amount: Amount } } }\n'
    )
    expect(written(planRenameLabel(keyed, { from: 'Amount', to: 'Price' }))).toMatchObject({
      tables: [{}, { fields: [{}, { name: 'amount', label: '$t:amount' }, {}] }],
      pages: [{ components: [{ columns: [{ field: 'amount', label: '$t:amount' }] }] }],
      languages: { translations: { en: { amount: 'Price' } } },
    })
  })
})

describe('rename_label of a kind of thing reaches the links named after it', () => {
  const LINKED = TEXT.replace(
    '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Paid] }\n',
    '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Paid] }\n' +
      '      - { id: 4, name: client, label: client, type: relationship, relatedTable: clients }\n' +
      '      - { id: 5, name: billed_to, label: Clients, type: relationship, relatedTable: clients }\n' +
      '      - { id: 6, name: client_reference, label: Client reference, type: single-line-text }\n'
  ).replace(
    '          table: invoices\n',
    '          table: invoices\n        columns:\n' +
      '          - { field: client, label: CLIENT }\n' +
      '          - { field: billed_to, label: Billed to }\n' +
      '          - { field: client_reference, label: Client reference }\n'
  )
  const CLIENTS = LINKED.replace('    name: clients\n', '    name: clients\n    label: Client\n')

  test('is not ambiguous with a link named after it', () => {
    const plan = planRenameLabel(inputOf(CLIENTS), { from: 'Clients', to: 'Customers' })
    expect(written(plan)).toMatchObject({
      tables: [{ name: 'clients', label: 'Customer', labelPlural: 'Customers' }, {}],
    })
  })

  test("renames a link's own label that is the old singular or plural", () => {
    const plan = planRenameLabel(inputOf(CLIENTS), { from: 'Clients', to: 'Customers' })
    expect(written(plan)).toMatchObject({
      tables: [
        {},
        {
          fields: [
            {},
            {},
            {},
            { name: 'client', label: 'customer' },
            { name: 'billed_to', label: 'Customers' },
            { name: 'client_reference', label: 'Customer reference' },
          ],
        },
      ],
    })
    expect(plan.kind === 'write' ? plan.changed : []).toEqual(
      expect.arrayContaining([
        { kind: 'label', name: 'customer', entity: 'Invoices' },
        { kind: 'label', name: 'Customers', entity: 'Invoices' },
      ])
    )
  })

  test('renames a link column headed with the old word, keeping one worded otherwise', () => {
    const plan = planRenameLabel(inputOf(CLIENTS), { from: 'Clients', to: 'Customers' })
    expect(written(plan)).toMatchObject({
      pages: [
        {
          components: [
            {
              columns: [
                { field: 'client', label: 'CUSTOMER' },
                { field: 'billed_to', label: 'Billed to' },
                { field: 'client_reference', label: 'Customer reference' },
              ],
            },
          ],
        },
      ],
    })
  })

  test('means the kind of thing, and every detail that says the same word follows', () => {
    const textual = inputOf(
      CLIENTS.replace(
        'name: client, label: client, type: relationship, relatedTable: clients',
        'name: client, label: Client, type: single-line-text'
      ).replace(/label: Company\b/, 'label: Client')
    )
    for (const from of ['Client', 'Clients'])
      expect(written(planRenameLabel(textual, { from, to: 'Customers' }))).toMatchObject({
        tables: [
          { labelPlural: 'Customers', fields: [{ label: 'Customer' }, {}] },
          { fields: [{}, {}, {}, { name: 'client', label: 'Customer' }, {}, {}] },
        ],
      })
  })

  test('leaves a detail that would be called as another one of its kind is', () => {
    const both = inputOf(CLIENTS.replace('label: Reference', 'label: Customer'))
    expect(written(planRenameLabel(both, { from: 'Clients', to: 'Customers' }))).toMatchObject({
      tables: [{}, { fields: [{ label: 'Customer' }, {}, {}, { label: 'client' }, {}, {}] }],
    })
  })

  test('offer the one name a sent name holds whole, with the call that fits', () => {
    const result = answered(planRenameLabel(INPUT, { from: 'column amount', to: 'Total' }))
    expect(result).toMatchObject({ reason: 'unknown-name', suggestions: ['Amount'] })
    expect(result?.summary).toBe(
      'Nothing in this app is called "column amount". Did you mean Amount? Call rename_label as in {"from":"Amount","to":"Total"}. Nothing was changed.'
    )
    expect(
      answered(planRenameLabel(INPUT, { from: 'column amount', to: 'Total', in: 'Invoices' }))
        ?.summary
    ).toContain('{"from":"Amount","to":"Total","in":"Invoices"}')
  })

  test('hears a name with an article and "field" beside it', () => {
    expect(
      written(planRenameLabel(INPUT, { from: 'the amount field', to: 'Total', in: 'Invoices' }))
    ).toMatchObject({ tables: [{}, { fields: [{}, { name: 'amount', label: 'Total' }, {}] }] })
  })

  test('show no call for a name holding no name of the app, or two of them', () => {
    for (const from of ['sound engineer', 'company email']) {
      const result = answered(planRenameLabel(INPUT, { from, to: 'X' }))
      expect(result).toMatchObject({ reason: 'unknown-name' })
      expect(result?.summary).toBe(`Nothing in this app is called "${from}".`)
    }
  })
})

const wordsIn = (plan: EditPlan) =>
  (written(plan) as { languages: { translations: Record<string, Record<string, string>> } })
    .languages.translations
const summaryOf = (plan: EditPlan): string => (plan.kind === 'write' ? plan.summary : '')

describe('rename_label in an app of two languages', () => {
  const TWO = `languages:
  default: en
  supported:
    - { code: en, label: English }
    - { code: fr, label: Français }
  translations:
    en:
      one: Client
      many: Clients
      name: Name
      help: These are the clients who will receive an invoice from us.
    fr:
      one: Entreprise
      many: Entreprises
      name: Nom
      add: Ajouter une entreprise
tables:
  - name: companies
    label: '$t:one'
    labelPlural: '$t:many'
    fields: [{ id: 1, name: title, label: '$t:name', type: single-line-text }]
  - name: contacts
    label: Contact
    labelPlural: Contacts
    fields:
      - { id: 1, name: title, label: '$t:name', type: single-line-text }
      - { id: 2, name: client_note, type: long-text }
pages:
  - name: contacts
    path: /contacts
    meta: { title: Address book }
    components:
      - { type: text, element: h1, content: Address book }
      - { type: button, content: New client, props: { href: /client/new } }
      - type: table
        dataSource: { table: contacts, filter: { label: Client } }
        columns: [{ field: title, label: '$t:name' }]
`

  test('changes the words of the language it was said in, and says which keeps its own', () => {
    const plan = planRenameLabel(inputOf(TWO), { from: 'Clients', to: 'Customers' })
    const { en, fr } = wordsIn(plan)
    expect(en).toMatchObject({ one: 'Customer', many: 'Customers' })
    expect(en?.['help']).toContain('the clients who')
    expect(fr?.['many']).toBe('Entreprises')
    expect(summaryOf(plan)).toBe(
      'Clients are now called Customers. Français keeps "Entreprises". One longer text still says "Clients": it was left as written. Their data is unchanged.'
    )
  })

  test('changes the texts written in place, a detail named by its stored name, never a value or an address', () => {
    expect(
      written(planRenameLabel(inputOf(TWO), { from: 'Clients', to: 'Customers' }))
    ).toMatchObject({
      tables: [
        { label: '$t:one', labelPlural: '$t:many' },
        { fields: [{}, { name: 'client_note', label: 'Customer note' }] },
      ],
      pages: [
        {
          components: [
            {},
            { content: 'New customer', props: { href: '/client/new' } },
            { dataSource: { filter: { label: 'Client' } } },
          ],
        },
      ],
    })
  })

  test('changes only the French words when the word said is French', () => {
    const plan = planRenameLabel(inputOf(TWO), { from: 'Entreprises', to: 'Sociétés' })
    const { en, fr } = wordsIn(plan)
    expect(fr).toMatchObject({ one: 'Société', many: 'Sociétés', add: 'Ajouter une société' })
    expect(en).toMatchObject({ one: 'Client', many: 'Clients' })
    expect(summaryOf(plan)).toContain('English keeps "Clients".')
  })

  test('gives a detail a word of its own when others are named by the same key', () => {
    const plan = planRenameLabel(inputOf(TWO), { from: 'Name', to: 'Full name', in: 'Contacts' })
    expect(written(plan)).toMatchObject({
      languages: {
        translations: {
          en: { name: 'Name', 'name-2': 'Full name' },
          fr: { name: 'Nom', 'name-2': 'Nom' },
        },
      },
      tables: [{ fields: [{ label: '$t:name' }] }, { fields: [{ label: '$t:name-2' }, {}] }],
      pages: [{ components: [{}, {}, { columns: [{ label: '$t:name-2' }] }] }],
    })
  })

  test('renames a page by a word only its title and heading show', () => {
    const plan = planRenameLabel(inputOf(TWO), { from: 'Address book', to: 'Directory' })
    expect(written(plan)).toMatchObject({
      pages: [
        {
          path: '/contacts',
          meta: { title: 'Directory' },
          components: [{ content: 'Directory' }, {}, {}],
        },
      ],
    })
    expect(summaryOf(plan)).toContain('The page Address book is now called Directory')
  })

  test('says Series for one and for several', () => {
    expect(
      written(planRenameLabel(inputOf(TWO), { from: 'Contacts', to: 'Series' }))
    ).toMatchObject({ tables: [{}, { label: 'Series', labelPlural: 'Series' }] })
  })
})

describe('rename_label of a kind of thing shown under the same name as another', () => {
  const TWO_LINES = `tables:
  - { name: quotes, label: Quote, labelPlural: Quotes, fields: [] }
  - name: quote_lines
    label: Line
    labelPlural: Lines
    fields: [{ id: 1, name: quote, type: relationship, relatedTable: quotes, relationType: many-to-one }]
  - { name: site_lines, label: Line, labelPlural: Lines, fields: [] }
`

  test('changes the labels of the one named, and leaves the other', () => {
    const plan = planRenameLabel(inputOf(TWO_LINES), { from: 'Lines of Quotes', to: 'Rows' })
    expect(written(plan)).toMatchObject({
      tables: [
        {},
        { name: 'quote_lines', label: 'Row', labelPlural: 'Rows' },
        { name: 'site_lines', label: 'Line', labelPlural: 'Lines' },
      ],
    })
    expect(summaryOf(plan)).toBe('Lines of Quotes are now called Rows. Their data is unchanged.')
  })

  test('asks which one a shared name means, and takes the answer in "in"', () => {
    expect(
      answered(planRenameLabel(inputOf(TWO_LINES), { from: 'Lines', to: 'Rows' }))
    ).toMatchObject({
      reason: 'ambiguous-name',
      suggestions: ['Lines of Quotes', 'Site lines'],
    })
    const plan = planRenameLabel(inputOf(TWO_LINES), {
      from: 'Lines',
      to: 'Rows',
      in: 'Lines of Quotes',
    })
    expect(written(plan)).toMatchObject({ tables: [{}, { labelPlural: 'Rows' }, {}] })
  })
})
