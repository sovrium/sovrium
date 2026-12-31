/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/**
 * A sales app and the Airtable base of the team that moves into it, for the
 * specs of an import that lands in the app's own tables
 * (`into-template.spec.ts`, US-CLI-IMPORT-INTO-TEMPLATE).
 *
 * THE APP is laid out as a table template is: the tables in files of their own
 * reached by `$ref`, a hand-written page on Contacts, accounts, and an
 * `import.yaml` of ordinary words beside `app.yaml`. It is written here rather
 * than scaffolded, so a template's own wording can change without a spec
 * moving; CLI-IMPORT-INTO-TEMPLATE-015 is the one that starts from a real template.
 *
 * THE BASE is served by the fake vendor server from a tree of its own: the
 * pinned capture holds Projects and Clients, which no sales template has. The
 * shapes are those of the pinned capture (`tables[].fields[].options`,
 * `records[].fields` keyed by field name, an empty cell left out). Every
 * person, company and address is invented.
 */

/** The base the team leaves. */
export const SALES_BASE_ID = 'appSales8RkWq2'
export const SALES_SOURCE = `airtable:${SALES_BASE_ID}`

/** The app's table files, keyed by their path in the project. */
const APP_FILES: Readonly<Record<string, string>> = {
  'app.yaml': `# Fernhill sales, hand-written: keep this comment
name: fernhill-sales
auth:
  allowSignUp: false
  strategies:
    - type: emailAndPassword
tables:
  - $ref: ./config/tables/companies.yaml
  - $ref: ./config/tables/contacts.yaml
  - $ref: ./config/tables/deals.yaml
pages:
  - $ref: ./config/pages/contacts.yaml
`,
  'config/tables/companies.yaml': `# The accounts we sell to.
id: 1
name: companies
label: Company
labelPlural: Companies
fields:
  - id: 1
    name: name
    label: Name
    type: single-line-text
    required: true
  - id: 2
    name: city
    label: City
    type: single-line-text
  - id: 3
    name: website
    label: Website
    type: url
  - id: 4
    name: status
    label: Status
    type: single-select
    options:
      - { value: Prospect, color: '#e2e8f0' }
      - { value: Customer, color: '#dcfce7' }
`,
  'config/tables/contacts.yaml': `# The people at those accounts.
id: 2
name: contacts
label: Contact
labelPlural: Contacts
fields:
  - id: 1
    name: name
    label: Name
    type: single-line-text
    required: true
  - id: 2
    name: email
    label: Email
    type: email
    # One person, one record.
    unique: true
  - id: 3
    name: phone
    label: Phone
    type: phone-number
  - id: 4
    name: role
    label: Role
    type: single-select
    options:
      - Owner
      - Buyer
  - id: 5
    name: company
    label: Company
    type: relationship
    relatedTable: companies
    relationType: many-to-one
    displayField: name
  - id: 6
    name: last_contacted
    label: Last contacted
    type: date
`,
  'config/tables/deals.yaml': `# What each account may buy.
id: 3
name: deals
label: Deal
labelPlural: Deals
fields:
  - id: 1
    name: name
    label: Deal
    type: single-line-text
    required: true
  - id: 2
    name: stage
    label: Stage
    type: single-select
    options:
      - { value: Lead, color: '#e2e8f0' }
      - { value: Proposal, color: '#dbeafe' }
      - { value: Won, color: '#dcfce7' }
  - id: 3
    name: amount
    label: Amount
    type: currency
    currency: EUR
  - id: 4
    name: company
    label: Company
    type: relationship
    relatedTable: companies
    relationType: many-to-one
    displayField: name
    required: true
`,
  'config/pages/contacts.yaml': `# Written by hand: an import never writes over it.
name: contacts
path: /contacts
access: authenticated
components:
  - type: text
    element: h1
    content: The people we sell to
  - type: table
    dataSource:
      table: contacts
    columns:
      - { field: name, label: Name }
      - { field: email, label: Email }
`,
}

/**
 * The words the app ships. "Clients" stands under two tables on purpose: some
 * teams call the company a client, others the person. A contact's name is one
 * field here, so its words say which two halves make it, and in which order.
 */
export const SALES_WORDS = `# What our tables may be called elsewhere, in English and in French.
words:
  companies:
    names: [company, account, accounts, client, clients, entreprise, entreprises, société, sociétés]
    fields:
      name: [company name, nom, raison sociale]
      city: [town, ville]
      website: [site, web site, site web]
    choices:
      status:
        Customer: [signed client, client signé]
  contacts:
    names: [person, people, client, clients, personne, personnes]
    fields:
      name: [full name, nom, nom complet, first name + last name, prénom + nom]
      email: [mail, email address, adresse e-mail]
      phone: [mobile, telephone, téléphone, portable]
      company: [company name, entreprise, société]
    choices:
      role:
        Owner: [patron, propriétaire]
  deals:
    names: [opportunity, opportunities, affaire, affaires]
    fields:
      name: [deal name, title, nom]
      amount: [value, montant]
`

/** The same words, for an app that keeps a person's first and last name in two fields. */
export const TWO_NAMES_WORDS = SALES_WORDS.replace(
  'name: [full name, nom, nom complet, first name + last name, prénom + nom]',
  'first_name: [given name, prénom]\n      last_name: [surname, nom, nom de famille]'
)

/** Give the app's Contacts a first and a last name in the place of its one name. */
export async function splitContactName(dir: string): Promise<void> {
  const table = join(dir, 'config', 'tables', 'contacts.yaml')
  const page = join(dir, 'config', 'pages', 'contacts.yaml')
  const one = '    name: name\n    label: Name\n    type: single-line-text\n    required: true\n'
  const two =
    '    name: first_name\n    label: First name\n    type: single-line-text\n' +
    '  - id: 7\n    name: last_name\n    label: Last name\n    type: single-line-text\n    required: true\n'
  await writeFile(table, (await readFile(table, 'utf-8')).replace(one, two), 'utf-8')
  await writeFile(
    page,
    (await readFile(page, 'utf-8')).replace(
      '{ field: name, label: Name }',
      '{ field: last_name, label: Last name }'
    ),
    'utf-8'
  )
}

/** Give the app's Companies its one link to another company, which is not a parent company. */
export async function addDeliveredWith(dir: string): Promise<void> {
  const table = join(dir, 'config', 'tables', 'companies.yaml')
  const link = `  - id: 5
    name: delivered_with
    label: Delivered with
    type: relationship
    relatedTable: companies
    relationType: many-to-one
    displayField: name
`
  await writeFile(table, `${await readFile(table, 'utf-8')}${link}`, 'utf-8')
}

/** Write the app into `dir`; `words` is the text of its `import.yaml`, or nothing for an app without one. */
export async function writeSalesApp(dir: string, words: string | undefined): Promise<void> {
  const files = { ...APP_FILES, ...(words === undefined ? {} : { 'import.yaml': words }) }
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await writeFile(join(dir, path), text, 'utf-8')
  }
}

interface AirtableField {
  readonly id: string
  readonly name: string
  readonly type: string
  readonly options?: Readonly<Record<string, unknown>>
}

interface AirtableRecord {
  readonly id: string
  readonly createdTime: string
  readonly fields: Readonly<Record<string, unknown>>
}

/** One table of the base, as the metadata and the records endpoints answer it. */
export interface AirtableTable {
  readonly id: string
  readonly name: string
  readonly fields: readonly AirtableField[]
  readonly records: readonly AirtableRecord[]
}

const CREATED = '2026-09-14T08:30:00.000Z'

const record = (id: string, fields: Readonly<Record<string, unknown>>): AirtableRecord => ({
  id,
  createdTime: CREATED,
  fields,
})

const select = (id: string, name: string, choices: readonly string[]): AirtableField => ({
  id,
  name,
  type: 'singleSelect',
  options: {
    choices: choices.map((choice, index) => ({
      id: `sel${id.slice(3, 13)}${String(index).padStart(4, '0')}`,
      name: choice,
      color: 'blueLight2',
    })),
  },
})

const link = (
  id: string,
  name: string,
  to: { readonly table: string; readonly inverse?: string; readonly single: boolean }
): AirtableField => ({
  id,
  name,
  type: 'multipleRecordLinks',
  options: {
    linkedTableId: to.table,
    isReversed: false,
    prefersSingleRecordLink: to.single,
    // A link from a table to itself has no field on the other side
    ...(to.inverse === undefined ? {} : { inverseLinkFieldId: to.inverse }),
  },
})

/** The ids of the base the specs name. */
export const SALES_IDS = {
  companies: { harbour: 'recCompanyHarbour1', vogt: 'recCompanyVogt0001' },
  contacts: {
    ines: 'recContactInes0001',
    marc: 'recContactMarc0001',
    ahmed: 'recContactAhmed001',
    clara: 'recContactClara001',
  },
  deals: {
    autumn: 'recDealAutumn00001',
    summer: 'recDealSummer00001',
    trial: 'recDealTrial000001',
  },
} as const

const T = {
  companies: 'tblCompanies00001',
  contacts: 'tblContacts000001',
  deals: 'tblDeals000000001',
  clients: 'tblClients0000001',
  suppliers: 'tblSuppliers00001',
} as const

/**
 * The team's base: 2 companies, 4 contacts, 3 deals, 2 clients nobody can place
 * and 2 suppliers the app has no table for.
 *
 * Inès and Marc share the address of their restaurant, one deal has no company,
 * and one amount is a sentence: what real records do to an app's rules.
 */
export const SALES_BASE: readonly AirtableTable[] = [
  {
    id: T.companies,
    name: 'Companies',
    fields: [
      { id: 'fldCompanyName001', name: 'Name', type: 'singleLineText' },
      { id: 'fldCompanyTown001', name: 'Town', type: 'singleLineText' },
      select('fldCompanyStatus1', 'Status', ['Prospect', 'Signed client']),
      link('fldCompanyPeople1', 'People', {
        table: T.contacts,
        inverse: 'fldContactEmploy1',
        single: false,
      }),
      link('fldCompanyDeals01', 'Deals', {
        table: T.deals,
        inverse: 'fldDealCompany001',
        single: false,
      }),
    ],
    records: [
      record(SALES_IDS.companies.harbour, {
        Name: 'Harbour Logistics',
        Town: 'Saint-Malo',
        Status: 'Signed client',
        People: [SALES_IDS.contacts.ahmed],
        Deals: [SALES_IDS.deals.autumn],
      }),
      record(SALES_IDS.companies.vogt, {
        Name: 'Vogt Design',
        Town: 'Zürich',
        Status: 'Prospect',
        People: [SALES_IDS.contacts.clara],
        Deals: [SALES_IDS.deals.summer],
      }),
    ],
  },
  {
    id: T.contacts,
    name: 'Contacts',
    fields: [
      { id: 'fldContactName001', name: 'Full name', type: 'singleLineText' },
      { id: 'fldContactMail001', name: 'E-mail', type: 'email' },
      { id: 'fldContactPhone01', name: 'Mobile', type: 'phoneNumber' },
      select('fldContactRole001', 'Role', ['Patron', 'Buyer', 'Sommelier']),
      link('fldContactEmploy1', 'Employer', {
        table: T.companies,
        inverse: 'fldCompanyPeople1',
        single: true,
      }),
      { id: 'fldContactDiet001', name: 'Dietary needs', type: 'singleLineText' },
    ],
    records: [
      record(SALES_IDS.contacts.ines, {
        'Full name': 'Inès Moreau',
        'E-mail': 'bonjour@lepetitnavire.example',
        Mobile: '+33 6 39 98 00 01',
        Role: 'Patron',
        'Dietary needs': 'No shellfish',
      }),
      record(SALES_IDS.contacts.marc, {
        'Full name': 'Marc Lefèvre',
        'E-mail': 'bonjour@lepetitnavire.example',
        Role: 'Sommelier',
      }),
      record(SALES_IDS.contacts.ahmed, {
        'Full name': 'Ahmed Benali',
        'E-mail': 'ahmed@harbour-logistics.example',
        Mobile: '+33 2 61 91 00 03',
        Role: 'Buyer',
        Employer: [SALES_IDS.companies.harbour],
      }),
      record(SALES_IDS.contacts.clara, {
        'Full name': 'Clara Vogt',
        'E-mail': 'clara@vogt-design.example',
        Employer: [SALES_IDS.companies.vogt],
        'Dietary needs': 'Vegetarian',
      }),
    ],
  },
  {
    id: T.deals,
    name: 'Deals',
    fields: [
      { id: 'fldDealName000001', name: 'Deal name', type: 'singleLineText' },
      select('fldDealStage00001', 'Stage', ['Lead', 'Tasting', 'Won']),
      { id: 'fldDealAmount0001', name: 'Amount', type: 'singleLineText' },
      link('fldDealCompany001', 'Company', {
        table: T.companies,
        inverse: 'fldCompanyDeals01',
        single: true,
      }),
    ],
    records: [
      record(SALES_IDS.deals.autumn, {
        'Deal name': 'Autumn menu',
        Stage: 'Won',
        Amount: '4800',
        Company: [SALES_IDS.companies.harbour],
      }),
      record(SALES_IDS.deals.summer, {
        'Deal name': 'Summer terrace',
        Stage: 'Tasting',
        Amount: '1250.50',
        Company: [SALES_IDS.companies.vogt],
      }),
      record(SALES_IDS.deals.trial, {
        'Deal name': 'Trial week',
        Stage: 'Lead',
        Amount: 'around 300, to be agreed',
      }),
    ],
  },
  {
    id: T.clients,
    name: 'Clients',
    fields: [
      { id: 'fldClientName0001', name: 'Name', type: 'singleLineText' },
      { id: 'fldClientTown0001', name: 'Town', type: 'singleLineText' },
    ],
    records: [
      record('recClientBrun00001', { Name: 'Maison Brun', Town: 'Cancale' }),
      record('recClientOdette001', { Name: 'Odette Riou', Town: 'Dinard' }),
    ],
  },
  {
    id: T.suppliers,
    name: 'Suppliers',
    fields: [
      { id: 'fldSupplierName01', name: 'Name', type: 'singleLineText' },
      { id: 'fldSupplierWhat01', name: 'Delivers', type: 'singleLineText' },
    ],
    records: [
      record('recSupplierMill001', { Name: 'Moulin de la Rance', Delivers: 'Flour' }),
      record('recSupplierSalt001', { Name: 'Salines du Golfe', Delivers: 'Salt' }),
    ],
  },
]

/**
 * The base where two links do not say by their target alone where they belong:
 * a company has a "Parent company", and a contact has two links to a company,
 * the one who introduced her standing before the one she works for.
 */
export const SALES_BASE_WITH_MORE_LINKS: readonly AirtableTable[] = SALES_BASE.map((table) => {
  if (table.name === 'Companies') {
    return {
      ...table,
      fields: [
        ...table.fields,
        link('fldCompanyParent1', 'Parent company', { table: T.companies, single: true }),
        link('fldCompanyIntros1', 'Introductions', {
          table: T.contacts,
          inverse: 'fldContactIntro01',
          single: false,
        }),
      ],
      records: table.records.map((one) =>
        one.id === SALES_IDS.companies.vogt
          ? { ...one, fields: { ...one.fields, 'Parent company': [SALES_IDS.companies.harbour] } }
          : { ...one, fields: { ...one.fields, Introductions: [SALES_IDS.contacts.clara] } }
      ),
    }
  }
  if (table.name === 'Contacts') {
    const introducedBy = link('fldContactIntro01', 'Introduced by', {
      table: T.companies,
      inverse: 'fldCompanyIntros1',
      single: true,
    })
    return {
      ...table,
      fields: table.fields.flatMap((field) =>
        field.name === 'Employer' ? [introducedBy, { ...field, name: 'Company' }] : [field]
      ),
      records: table.records.map(({ fields: { Employer, ...fields }, ...one }) => ({
        ...one,
        fields: {
          ...fields,
          ...(Employer === undefined ? {} : { Company: Employer }),
          ...(one.id === SALES_IDS.contacts.clara
            ? { 'Introduced by': [SALES_IDS.companies.harbour] }
            : {}),
        },
      })),
    }
  }
  return table
})

/** The base with the records of one table replaced by what `change` makes of them. */
export function withRecords(
  base: readonly AirtableTable[],
  table: string,
  change: (records: readonly AirtableRecord[]) => readonly AirtableRecord[]
): readonly AirtableTable[] {
  return base.map((one) => (one.name === table ? { ...one, records: change(one.records) } : one))
}

/** One record with some of its cells given other values, `undefined` emptying a cell. */
export function withCells(
  records: readonly AirtableRecord[],
  id: string,
  cells: Readonly<Record<string, unknown>>
): readonly AirtableRecord[] {
  return records.map((one) =>
    one.id === id
      ? {
          ...one,
          fields: Object.fromEntries(
            Object.entries({ ...one.fields, ...cells }).filter(([, value]) => value !== undefined)
          ),
        }
      : one
  )
}

/** The base once one field of a table is removed there, its values with it. */
export function withoutField(
  base: readonly AirtableTable[],
  table: string,
  field: string
): readonly AirtableTable[] {
  return base.map((one) =>
    one.name === table
      ? {
          ...one,
          fields: one.fields.filter((other) => other.name !== field),
          records: one.records.map((record) => ({
            ...record,
            fields: Object.fromEntries(
              Object.entries(record.fields).filter(([name]) => name !== field)
            ),
          })),
        }
      : one
  )
}

/** A record added to the base after the first import. */
export const newRecord = record

/** The tree the fake vendor server reads, holding this base as the one Airtable answers with. */
export async function writeVendorRoot(
  root: string,
  base: readonly AirtableTable[]
): Promise<string> {
  const version = '2026-12-24'
  const dir = join(root, 'scripts', 'baselines', 'import-sources', 'airtable', version)
  await mkdir(join(dir, 'samples'), { recursive: true })
  const write = (path: string, value: unknown) =>
    writeFile(join(dir, path), JSON.stringify(value), 'utf-8')
  await write('samples/tables.json', {
    tables: base.map(({ id, name, fields }) => ({
      id,
      name,
      primaryFieldId: fields[0]?.id,
      fields,
      views: [{ id: `viw${id.slice(3)}`, name: 'Grid view', type: 'grid' }],
    })),
  })
  for (const table of base) await write(`samples/${table.id}.json`, { records: table.records })
  await write('manifest.json', {
    tool: 'airtable',
    kinds: ['tables'],
    version,
    retrieved: version,
    pins: 'An invented sales base in the shapes of the pinned capture.',
    pageContract: null,
    account: 'None: nothing here was read from an account.',
    repull: 'Written by the spec that serves it.',
    sources: [{ url: 'https://airtable.com/developers/web/api/list-records' }],
    files: [{ path: 'samples/tables.json', origin: 'synthetic', bytes: 0, sha256: '0'.repeat(64) }],
    fake: {
      realBaseUrl: 'https://api.airtable.com',
      auth: { header: 'Authorization', prefix: 'Bearer ' },
      routes: [
        {
          method: 'GET',
          path: '/v0/meta/bases/{baseId}/tables',
          sample: 'samples/tables.json',
        },
        ...base.map((table) => ({
          method: 'GET',
          path: `/v0/{baseId}/${table.id}`,
          sample: `samples/${table.id}.json`,
          paginate: {
            style: 'token',
            in: 'query',
            itemsKey: 'records',
            sizeParam: 'pageSize',
            cursorParam: 'offset',
            nextKey: 'offset',
            doneValue: 'omit',
          },
        })),
      ],
    },
  })
  return root
}
