/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { readAppText } from '@/specs/helpers/app-layout'
import {
  inWindow,
  readProject,
  runOp,
  seedProject,
  whileRunning,
  withProject,
  type OpResult,
  type ProjectFiles,
} from '@/specs/helpers/edit-operation-project'

/**
 * E2E Tests for the words an edit operation answers to, the words it answers
 * with, and what the AI is told about the app
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations-words.md
 *         (US-AI-EDIT-OPERATIONS-WORDS)
 *
 * The app speaks English and French: each word is written once per language
 * and named by a key. The same names in one language: specs/ai/edit-operations.spec.ts
 */

test.use({ serverMode: 'inprocess' })

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Every word of the bilingual app. */
const LANGUAGES = `default: en
supported:
  - { code: en, locale: en-GB, label: English, direction: ltr }
  - { code: fr, locale: fr-FR, label: Français, direction: ltr }
translations:
  en:
    clients.one: 'Client'
    clients.many: 'Clients'
    clients.tab: 'Clients · Atelier Lune'
    clients.add: 'Add a client'
    clients.help: 'These are the clients who will receive an invoice from us at the end of the month.'
    clients.name: 'Name'
    clients.phone: 'Phone'
    clients.level: 'Level'
    level.gold: 'Gold'
    level.silver: 'Silver'
    bills.one: 'Bill'
    bills.many: 'Bills'
    bills.amount: 'Amount'
    bills.page: 'Supplier bills'
  fr:
    clients.one: 'Entreprise'
    clients.many: 'Entreprises'
    clients.tab: 'Entreprises · Atelier Lune'
    clients.add: 'Ajouter une entreprise'
    clients.help: 'Les entreprises qui recevront une facture de notre part à la fin du mois.'
    clients.name: 'Nom'
    clients.phone: 'Téléphone'
    clients.level: 'Niveau'
    level.gold: 'Or'
    level.silver: 'Argent'
    bills.one: 'Facture'
    bills.many: 'Factures'
    bills.amount: 'Montant'
    bills.page: 'Factures des fournisseurs'
`

const CLIENTS_TABLE = `id: 1
name: companies
label: '$t:clients.one'
labelPlural: '$t:clients.many'
fields:
  - { id: 1, name: title, label: '$t:clients.name', type: single-line-text, required: true }
  - { id: 2, name: phone, label: '$t:clients.phone', type: phone-number }
  - id: 3
    name: level
    label: '$t:clients.level'
    type: single-select
    options:
      - { value: Gold, label: '$t:level.gold' }
      - { value: Silver, label: '$t:level.silver' }
permissions: { read: all, create: all, update: all, delete: all }
`

const BILLS_TABLE = `id: 2
name: bills
label: '$t:bills.one'
labelPlural: '$t:bills.many'
fields:
  - { id: 1, name: amount, label: '$t:bills.amount', type: decimal, required: true }
permissions: { read: all, create: all, update: all, delete: all }
`

const MENU = `type: sidebar
groups:
  - items:
      - { label: '$t:clients.many', href: /companies }
      - { label: '$t:bills.page', href: /bills }
`

const CLIENTS_PAGE = `name: companies
path: /companies
meta: { title: '$t:clients.tab' }
components:
  - $menu
  - { type: text, element: h1, content: '$t:clients.many' }
  - { type: text, content: '$t:clients.help' }
  - { type: button, content: '$t:clients.add' }
  - type: table
    dataSource: { table: companies }
    columns:
      - { field: title }
      - { field: phone }
`

const BILLS_PAGE = `name: bills
path: /bills
meta: { title: '$t:bills.page' }
components:
  - $menu
  - type: table
    dataSource: { table: bills }
    columns:
      - { field: amount }
`

const indent = (text: string, by: number): string =>
  text
    .trimEnd()
    .split('\n')
    .map((line, index) => (index === 0 ? line : `${' '.repeat(by)}${line}`))
    .join('\n')

/** The bilingual app in one file. */
const BILINGUAL = `# Atelier Lune, in English and in French.
name: atelier
version: 1.0.0
languages:
  ${indent(LANGUAGES, 2)}
tables:
  - ${indent(CLIENTS_TABLE, 4)}
  - ${indent(BILLS_TABLE, 4)}
pages:
  - ${indent(CLIENTS_PAGE.replace('$menu', indent(MENU, 4)), 4)}
  - ${indent(BILLS_PAGE.replace('$menu', indent(MENU, 4)), 4)}
`

/** The same app, one part to a file, as a template is written. */
const BILINGUAL_FILES: ProjectFiles = {
  'app.yaml': `# Atelier Lune, in English and in French.
name: atelier
version: 1.0.0
languages: { $ref: ./config/languages.yaml }
tables:
  - $ref: ./config/companies.yaml
  - $ref: ./config/bills.yaml
pages:
  - $ref: ./config/companies-page.yaml
  - $ref: ./config/bills-page.yaml
`,
  'config/languages.yaml': LANGUAGES,
  'config/companies.yaml': CLIENTS_TABLE,
  'config/bills.yaml': BILLS_TABLE,
  'config/menu.yaml': MENU,
  'config/companies-page.yaml': CLIENTS_PAGE.replace('$menu', '$ref: ./menu.yaml'),
  'config/bills-page.yaml': BILLS_PAGE.replace('$menu', '$ref: ./menu.yaml'),
}

/** The clients and deals of a studio that speaks one language. */
const ONE_LANGUAGE = `# Atelier Lune, in English.
name: atelier
version: 1.0.0
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
    permissions: { read: all, create: all, update: all, delete: all }
  - id: 2
    name: campaigns
    label: Campaign
    labelPlural: Campaigns
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
    permissions: { read: all, create: all, update: all, delete: all }
  - id: 3
    name: deals
    label: Deal
    labelPlural: Deals
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
      - { id: 2, name: amount, label: Amount, type: decimal }
      - { id: 3, name: stage, label: Stage, type: single-select, options: [New, Won] }
      - { id: 4, name: close_on, label: Expected close, type: date }
      - { id: 5, name: source, label: Where it came from, type: single-line-text }
      - { id: 6, name: notes, label: Notes, type: long-text }
      - { id: 7, name: email, label: Contact email, type: email }
      - { id: 8, name: phone, label: Contact phone, type: phone-number }
      - { id: 9, name: chance, label: Chance, type: percentage }
      - { id: 10, name: urgent, label: Urgent, type: checkbox }
      - { id: 11, name: lost_reason, label: Why it was lost, type: single-line-text }
      - { id: 12, name: site, label: Website, type: url }
    permissions: { read: all, create: all, update: all, delete: all }
pages:
  - name: clients
    path: /clients
    meta: { title: Clients }
    components:
      - type: sidebar
        groups:
          - items:
              - { label: Clients, href: /clients }
              - { label: Campaigns, href: /campaigns }
      - { type: text, element: h1, content: Clients }
      - { type: button, content: Add a client }
      - type: table
        dataSource: { table: clients }
        columns: [{ field: company }]
  - name: campaigns
    path: /campaigns
    meta: { title: Campaigns }
    components:
      - { type: text, element: h1, content: Campaigns }
      - { type: button, content: Add a campaign }
`

const appText = readAppText

/** The words of one language, by key, as the file holds them. */
async function wordsOf(root: string, language: 'en' | 'fr'): Promise<Record<string, string>> {
  const parsed = Bun.YAML.parse(await appText(root)) as {
    languages: { translations: Record<string, Record<string, string>> }
  }
  return parsed.languages.translations[language] ?? {}
}

/** Nothing the person reads is a key. */
const expectNoKey = (answer: unknown): void => {
  const text = JSON.stringify(answer)
  expect(text).not.toContain('$t:')
  expect(text).not.toMatch(/\b(clients|bills|level)\.(one|many|name|phone|level|page|gold)\b/)
}

const expectDone = (result: OpResult): void => {
  expect(result.status, result.summary).toBe('done')
}

// ---------------------------------------------------------------------------
// The behaviours
// ---------------------------------------------------------------------------

async function expectBothLanguagesHeard(): Promise<void> {
  // GIVEN: an app in English and French
  await withProject(BILINGUAL, async (root) => {
    // WHEN: a detail is added to "Clients", and another to "Entreprises"
    expectDone(await runOp(root, 'add_field', { entity: 'Clients', name: 'City', kind: 'text' }))
    expectDone(
      await runOp(root, 'add_field', { entity: 'Entreprises', name: 'SIRET', kind: 'text' })
    )

    // THEN: both are on the same kind of thing
    const app = Bun.YAML.parse(await appText(root)) as {
      tables: ReadonlyArray<{ name: string; fields: ReadonlyArray<{ name: string }> }>
    }
    expect(app.tables).toHaveLength(2)
    expect(app.tables[0]?.fields.map((field) => field.name)).toEqual([
      'title',
      'phone',
      'level',
      'city',
      'siret',
    ])
  })
}

async function expectNoAnswerHoldsAKey(): Promise<void> {
  // GIVEN: an app in English and French, holding a client
  await withProject(BILINGUAL, async (root) => {
    await seedProject(root, {
      companies:
        'records:\n  - { key: halden, fields: { title: Halden, phone: "+33639985678", level: Gold } }\n',
    })

    // WHEN: each kind of operation is made, refused or held
    const calls: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ['where_is', { query: 'Clients' }],
      ['add_field', { entity: 'Clients', name: 'City', kind: 'text' }],
      ['add_field', { entity: 'Nobody', name: 'City', kind: 'text' }],
      ['change', { thing: 'Level', in: 'Clients', setting: 'choices', value: ['Silver'] }],
      ['change', { thing: 'Phone', in: 'Clients', setting: 'required', value: true }],
      ['add_page', { entity: 'Clients', pattern: 'board', by: 'Level' }],
      ['add_summary', { entity: 'Bills', show: 'total', of: 'Amount' }],
      ['set_access', { entity: 'Clients', can: 'delete', who: 'signed-in' }],
      ['remove', { thing: 'Phone', in: 'Clients' }],
      ['remove', { thing: 'Clients' }],
    ]
    const answers: OpResult[] = []
    for (const [name, args] of calls) {
      const result = await runOp(root, name, args)
      // THEN: no answer holds a key
      expectNoKey(result)
      answers.push(result)
    }

    // AND: they are every kind of answer, and they name the clients as the app does
    expect(new Set(answers.map((answer) => answer.status))).toEqual(
      new Set(['found', 'done', 'refused', 'needs-consent'])
    )
    expect(answers[1]?.summary).toContain('Clients')
    expect(answers[2]?.summary).toContain('Clients')
  })
}

async function expectNoSecondKindOfTheSameName(): Promise<void> {
  // GIVEN: an app whose clients are "Entreprises" in French
  await withProject(BILINGUAL, async (root) => {
    // WHEN: "Entreprises" is added as a new kind of thing
    const result = await runOp(root, 'add_entities', {
      entities: [{ name: 'Entreprises', fields: [{ name: 'Nom', kind: 'text' }] }],
    })

    // THEN: nothing is written, and the answer names the clients
    expect(result.status).not.toBe('done')
    expect(await appText(root)).toBe(BILINGUAL)
    expect(result.summary).toContain('Clients')
    // AND: a name the app does not show is taken
    expectDone(
      await runOp(root, 'add_entities', {
        entities: [{ name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] }],
      })
    )
  })
}

async function expectNoSecondDetailOfTheSameName(): Promise<void> {
  // GIVEN: clients with a phone, "Téléphone" in French
  await withProject(BILINGUAL, async (root) => {
    // WHEN: "Téléphone" is added to them
    const result = await runOp(root, 'add_field', {
      entity: 'Clients',
      name: 'Téléphone',
      kind: 'phone',
    })

    // THEN: nothing is written, and the answer names the phone
    expect(result.status).not.toBe('done')
    expect(await appText(root)).toBe(BILINGUAL)
    expect(result.summary).toContain('Phone')
  })
}

async function expectWordRenamedInItsLanguage(): Promise<void> {
  // GIVEN: an app whose menu, page title, heading and button say clients, in two languages
  await withProject(BILINGUAL, async (root) => {
    const french = await wordsOf(root, 'fr')

    // WHEN: Clients become Customers
    const result = await runOp(root, 'rename_label', { from: 'Clients', to: 'Customers' })

    // THEN: every English label follows, one and several; French is what it was
    expectDone(result)
    const words = await wordsOf(root, 'en')
    expect(words['clients.many']).toBe('Customers')
    expect(words['clients.one']).toBe('Customer')
    expect(words['clients.tab']).toBe('Customers · Atelier Lune')
    expect(words['clients.add']).toBe('Add a customer')
    expect(await wordsOf(root, 'fr')).toEqual(french)

    // AND: the answer says that French keeps its word
    expect(result.summary).toMatch(/french|français/i)
    // AND: the page shows it
    await whileRunning(root, async (url) => {
      const page = await (await fetch(`${url}/companies`)).text()
      expect(page).toContain('Add a customer')
      expect(page).toContain('Customers · Atelier Lune')
    })
  })
}

async function expectWordRenamedInOneLanguage(): Promise<void> {
  // GIVEN: an app in one language whose menu and page say Clients
  await withProject(ONE_LANGUAGE, async (root) => {
    // WHEN: Clients become Customers
    expectDone(await runOp(root, 'rename_label', { from: 'Clients', to: 'Customers' }))

    // THEN: the menu, the page and its button say it, and nothing shown says Clients
    const text = await appText(root)
    expect(text).toContain('{ label: Customers, href: /clients }')
    expect(text).toMatch(/title: '?Customers/)
    expect(text).toMatch(/content: '?Customers/)
    expect(text).toMatch(/content: '?Add a customer/)
    expect(text).toMatch(/label: '?Customer'?\n/)
    expect(text).not.toMatch(/\bClients?\b/)
  })
}

async function expectSentencesLeft(): Promise<void> {
  // GIVEN: a sentence of more than six words that says clients
  await withProject(BILINGUAL, async (root) => {
    const before = await wordsOf(root, 'en')

    // WHEN: Clients become Customers
    const result = await runOp(root, 'rename_label', { from: 'Clients', to: 'Customers' })

    // THEN: the sentence is what it was, and the answer counts it
    expectDone(result)
    expect((await wordsOf(root, 'en'))['clients.help']).toBe(before['clients.help'])
    expect(result.summary).toMatch(/\b(1|one)\b[^.]*\btext/i)
  })
}

async function expectSeriesForOneAndForSeveral(): Promise<void> {
  // GIVEN: campaigns
  await withProject(ONE_LANGUAGE, async (root) => {
    // WHEN: they become Series
    expectDone(await runOp(root, 'rename_label', { from: 'Campaigns', to: 'Series' }))

    // THEN: the app says Series for several and for one
    const text = await appText(root)
    expect(text).toMatch(/\n {4}label: '?Series'?\n/)
    expect(text).toMatch(/labelPlural: '?Series'?\n/)
    expect(text).toContain('{ label: Series, href: /campaigns }')
    expect(text).toMatch(/content: '?Add a series'?/)
    expect(text).not.toMatch(/\bSery\b/i)
  })
}

async function expectPageFoundByItsShownName(): Promise<void> {
  // GIVEN: a page the menu calls "Supplier bills", at /bills
  await withProject(BILINGUAL, async (root) => {
    // WHEN: "Supplier bills" is looked for
    const found = await runOp(root, 'where_is', { query: 'Supplier bills' })

    // THEN: that page is the one found
    expectNoKey(found)
    expect(JSON.stringify(found)).toContain('/bills')

    // WHEN: "Supplier bills" is removed
    expectDone(await runOp(root, 'remove', { thing: 'Supplier bills' }))

    // THEN: that page is gone, and the bills themselves stay
    const app = Bun.YAML.parse(await appText(root)) as {
      pages: ReadonlyArray<{ path: string }>
      tables: ReadonlyArray<{ name: string }>
    }
    expect(app.pages.map((page) => page.path)).toEqual(['/companies'])
    expect(app.tables.map((table) => table.name)).toEqual(['companies', 'bills'])
  })
}

async function expectAiToldTheWholeApp(): Promise<void> {
  // GIVEN: an app in many files and two languages
  await withProject(BILINGUAL_FILES, async (root) => {
    await inWindow(root, async (window) => {
      // WHEN: a request is sent
      await window.say('What would you like to change?')

      // THEN: the AI reads each kind of thing with its details, in the app's own words
      const read = JSON.stringify(window.fake.requests()[0]?.messages ?? [])
      for (const word of ['Clients', 'Name', 'Phone', 'Level', 'Bills', 'Amount']) {
        expect(read).toContain(word)
      }
      expectNoKey(read)
    })
  })
}

/** Quotes and invoices, each with its own lines. */
const TWO_LINES = `# Atelier Lune: what is quoted, and what is invoiced.
name: atelier
version: 1.0.0
tables:
  - id: 1
    name: quotes
    label: Quote
    labelPlural: Quotes
    fields:
      - { id: 1, name: number, label: Number, type: single-line-text, required: true }
  - id: 2
    name: quote_lines
    label: Line
    labelPlural: Lines
    fields:
      - { id: 1, name: what, label: What, type: single-line-text, required: true }
      - { id: 2, name: quote, label: Quote, type: relationship, relatedTable: quotes, relationType: many-to-one }
  - id: 3
    name: invoices
    label: Invoice
    labelPlural: Invoices
    fields:
      - { id: 1, name: number, label: Number, type: single-line-text, required: true }
  - id: 4
    name: invoice_lines
    label: Line
    labelPlural: Lines
    fields:
      - { id: 1, name: what, label: What, type: single-line-text, required: true }
      - { id: 2, name: invoice, label: Invoice, type: relationship, relatedTable: invoices, relationType: many-to-one }
`

async function expectSameNameToldApart(): Promise<void> {
  // GIVEN: an app with the lines of its quotes and the lines of its invoices
  await withProject(TWO_LINES, async (root) => {
    // WHEN: a request is sent
    await inWindow(root, async (window) => {
      await window.say('What would you like to change?')

      // THEN: the AI reads which lines are which
      const read = JSON.stringify(window.fake.requests()[0]?.messages ?? [])
      expect(read).toContain('Lines of Quotes')
      expect(read).toContain('Lines of Invoices')
    })

    // WHEN: a detail is added to "Lines" alone
    const unsure = await runOp(root, 'add_field', { entity: 'Lines', name: 'Unit', kind: 'text' })

    // THEN: nothing is written, and the answer names both
    expect(unsure.status).toBe('refused')
    expect(unsure.summary).toContain('Lines of Quotes')
    expect(unsure.summary).toContain('Lines of Invoices')

    // WHEN: it is added to the "Lines of Invoices"
    const sure = await runOp(root, 'add_field', {
      entity: 'Lines of Invoices',
      name: 'Unit',
      kind: 'text',
    })

    // THEN: the lines of the invoices have it, and those of the quotes do not
    expect(sure.status, sure.summary).toBe('done')
    const { tables } = Bun.YAML.parse((await readProject(root))['app.yaml'] ?? '') as {
      readonly tables: ReadonlyArray<{
        readonly name: string
        readonly fields: ReadonlyArray<{ readonly label: string }>
      }>
    }
    const having = tables
      .filter((table) => table.fields.some((field) => field.label === 'Unit'))
      .map((table) => table.name)
    expect(having).toEqual(['invoice_lines'])
  })
}

async function expectFoundByAnyShownWord(): Promise<void> {
  // GIVEN: an app in English and French whose clients have a level, Gold or Silver
  await withProject(BILINGUAL, async (root) => {
    for (const [query, answer] of [
      ['Silver', /Level/],
      ['Argent', /Level/],
      ['Entreprises', /Clients/],
      ['factures', /Bills/],
      ['the bills page', /\/bills/],
    ] as const) {
      // WHEN: a choice, a French word or a name with "page" beside it is looked for
      const result = await runOp(root, 'where_is', { query })

      // THEN: the answer names where it is
      expect(result.summary, query).not.toMatch(/nothing in this app is called/i)
      expect(result.summary, query).toMatch(answer)
      expectNoKey(result)
    }
  })
}

async function expectEveryDetailListed(): Promise<void> {
  // GIVEN: deals with twelve details
  await withProject(ONE_LANGUAGE, async (root) => {
    // WHEN: "Deals" is looked for
    const result = await runOp(root, 'where_is', { query: 'Deals' })

    // THEN: the answer lists every one of them
    const read = JSON.stringify(result)
    for (const detail of [
      'Title',
      'Amount',
      'Stage',
      'Expected close',
      'Where it came from',
      'Notes',
      'Contact email',
      'Contact phone',
      'Chance',
      'Urgent',
      'Why it was lost',
      'Website',
    ]) {
      expect(read).toContain(detail)
    }
  })
}

async function expectGoingBackNamesNoFalseLoss(): Promise<void> {
  // GIVEN: an app in many files and two languages holding a client, and a detail added since
  await withProject(BILINGUAL_FILES, async (root) => {
    await seedProject(root, {
      companies:
        'records:\n  - { key: halden, fields: { title: Halden, phone: "+33639985678", level: Gold } }\n',
    })
    await inWindow(root, async (window) => {
      const { change } = await window.ask('add_entities', {
        entities: [{ name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] }],
      })
      expect(change, 'the suppliers were not added').toBeDefined()

      // WHEN: the person goes back to before it
      const quiet = await window.goBack(0)

      // THEN: no loss is named: every record there was is still there after
      expect(quiet?.kind).not.toBe('data-loss')
      expectNoKey(quiet ?? {})
    })
  })

  // GIVEN: the same app, a supplier recorded since the request
  await withProject(BILINGUAL_FILES, async (root) => {
    await inWindow(root, async (window) => {
      const { change } = await window.ask('add_entities', {
        entities: [{ name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] }],
      })
      expect(change, 'the suppliers were not added').toBeDefined()
      await seedProject(root, {
        suppliers: 'records:\n  - { key: papier, fields: { name: Papeterie du Port } }\n',
      })

      // WHEN: the person goes back to before it
      const refused = await window.goBack(0)

      // THEN: it is refused, and the one supplier in the way is named in the app's own words
      expect(refused?.type).toBe('error')
      expect(JSON.stringify(refused)).toContain('1 supplier,')
      expectNoKey(refused ?? {})
    })
  })
}

// ---------------------------------------------------------------------------

test.describe('US-AI-EDIT-OPERATIONS-WORDS: my app answers to the words I read on it', () => {
  test(
    'CLI-OP-WORDS-001: should hear a kind of thing by its word in each language the app speaks',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: clients, "Entreprises" in French
      // WHEN: a detail is added by each name
      // THEN: both are on the same kind of thing
      await expectBothLanguagesHeard()
    }
  )

  test(
    'CLI-OP-WORDS-002: should never answer with a translation key, whatever the operation and its outcome',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app in two languages
      // WHEN: each kind of operation is made, refused or held
      // THEN: no answer holds a key
      await expectNoAnswerHoldsAKey()
    }
  )

  test(
    'CLI-OP-WORDS-003: should not add a kind of thing the app already shows in another of its languages',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: clients, "Entreprises" in French
      // WHEN: "Entreprises" is added as new
      // THEN: nothing is written and the clients are named
      await expectNoSecondKindOfTheSameName()
    }
  )

  test(
    'CLI-OP-WORDS-004: should not add a detail the kind of thing already shows in another language',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a phone, "Téléphone" in French
      // WHEN: "Téléphone" is added
      // THEN: nothing is written and the phone is named
      await expectNoSecondDetailOfTheSameName()
    }
  )

  test(
    'CLI-OP-WORDS-005: should rename Clients to Customers in the menu, page title, heading and button in English, French unchanged',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a menu, a title, a heading and a button that say clients
      // WHEN: Clients become Customers
      // THEN: each follows in English, French is unchanged and named
      await expectWordRenamedInItsLanguage()
    }
  )

  test(
    'CLI-OP-WORDS-006: should rename a word in the menu, the page and its button of an app in one language',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app in one language
      // WHEN: Clients become Customers
      // THEN: nothing shown says Clients
      await expectWordRenamedInOneLanguage()
    }
  )

  test(
    'CLI-OP-WORDS-007: should leave a sentence that says clients unchanged, and answer that one text still says it',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a sentence that says clients
      // WHEN: Clients become Customers
      // THEN: it is unchanged and counted
      await expectSentencesLeft()
    }
  )

  test(
    'CLI-OP-WORDS-008: should say Series for one and for several',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: campaigns
      // WHEN: they become Series
      // THEN: the app says Series for one and for several
      await expectSeriesForOneAndForSeveral()
    }
  )

  test(
    'CLI-OP-WORDS-009: should find and remove the page shown in the menu as "Supplier bills"',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a page called "Supplier bills" in the menu, at /bills
      // WHEN: it is looked for, then removed, by that name
      // THEN: that page is the one, and the bills stay
      await expectPageFoundByItsShownName()
    }
  )

  test(
    'CLI-OP-WORDS-010: should tell the AI each kind of thing with its details, whatever the number of files',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app in many files and two languages
      // WHEN: a request is sent
      // THEN: the AI reads its kinds of thing and their details
      await expectAiToldTheWholeApp()
    }
  )

  test(
    'CLI-OP-WORDS-011: should list every one of the twelve details of deals in the answer',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: deals with twelve details
      // WHEN: "Deals" is looked for
      // THEN: the twelve are listed
      await expectEveryDetailListed()
    }
  )

  test(
    'CLI-OP-WORDS-012: should name no false loss when going back, and what is in the way in the words of the app',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app in many files and two languages
      // WHEN: the person goes back to before a request
      // THEN: only what would really go, or is in the way, is named
      await expectGoingBackNamesNoFalseLoss()
    }
  )

  test(
    'CLI-OP-WORDS-013: should tell the AI Lines of Quotes and Lines of Invoices, and refuse a detail added to Lines alone',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the lines of the quotes, and the lines of the invoices
      // WHEN: a request is sent, then a detail added to each name
      // THEN: each is named with what it belongs to
      await expectSameNameToldApart()
    }
  )

  test(
    'CLI-OP-WORDS-014: should find a choice, a French word, and a page looked for with the word "page"',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: clients with a level, in an app in English and French
      // WHEN: "Silver", "Argent", "factures" and "the bills page" are looked for
      // THEN: each answer names where it is
      await expectFoundByAnyShownWord()
    }
  )

  test(
    'CLI-OP-WORDS-REGRESSION: an app in two languages is understood, and answers, in its own words',
    { tag: ['@regression', '@domain:ai'] },
    async () => {
      test.setTimeout(300_000)

      await test.step('CLI-OP-WORDS-001: both languages are heard', async () => {
        await expectBothLanguagesHeard()
      })

      await test.step('CLI-OP-WORDS-002: no answer holds a key', async () => {
        await expectNoAnswerHoldsAKey()
      })

      await test.step('CLI-OP-WORDS-003: no second kind of the same name', async () => {
        await expectNoSecondKindOfTheSameName()
      })

      await test.step('CLI-OP-WORDS-004: no second detail of the same name', async () => {
        await expectNoSecondDetailOfTheSameName()
      })

      await test.step('CLI-OP-WORDS-005: a word follows in its language', async () => {
        await expectWordRenamedInItsLanguage()
      })

      await test.step('CLI-OP-WORDS-006: a word follows in one language', async () => {
        await expectWordRenamedInOneLanguage()
      })

      await test.step('CLI-OP-WORDS-007: a sentence is left and counted', async () => {
        await expectSentencesLeft()
      })

      await test.step('CLI-OP-WORDS-008: Series is one and several', async () => {
        await expectSeriesForOneAndForSeveral()
      })

      await test.step('CLI-OP-WORDS-009: a page by its shown name', async () => {
        await expectPageFoundByItsShownName()
      })

      await test.step('CLI-OP-WORDS-010: the AI is told the whole app', async () => {
        await expectAiToldTheWholeApp()
      })

      await test.step('CLI-OP-WORDS-011: every detail is listed', async () => {
        await expectEveryDetailListed()
      })

      await test.step('CLI-OP-WORDS-012: going back names no false loss', async () => {
        await expectGoingBackNamesNoFalseLoss()
      })

      await test.step('CLI-OP-WORDS-013: two kinds of the same name', async () => {
        await expectSameNameToldApart()
      })

      await test.step('CLI-OP-WORDS-014: found by any word shown', async () => {
        await expectFoundByAnyShownWord()
      })
    }
  )
})
