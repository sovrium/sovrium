/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { tableReference, tablesHolding } from '@/specs/fixtures/organizations-core'
import { userAccessInsert } from '@/specs/fixtures/user-access-seed'
import { fileTwins, MISSING_ID } from '@/specs/helpers/two-organizations'
import organizationPluginRoutes from '../../scripts/baselines/organization-plugin-routes.json'
import {
  countNamed,
  expectAcceptedByValidate,
  expectRefusedByValidate,
  fileRecord,
  listed,
  membersOf,
  membershipPath,
  myOrganizations,
  observed,
  readJson,
} from './_organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Browser, Page } from '@playwright/test'

/**
 * E2E Tests for customer organisations (`auth.organizations`): one app serving
 * several customers, each in its own organisation.
 *
 * Source story: docs/user-stories/as-developer/authentication/tenant-organizations.md
 *   → US-AUTH-TENANT-ORGANIZATIONS
 * Decision: DEC-2028 (ADR-185)
 * Schemas: src/domain/models/app/auth/organizations.ts,
 *          src/domain/models/api/auth/organizations/organizations.ts
 *
 * No criterion asserts a 404 before a request to the same address, or its sibling, succeeded for
 * the person it belongs to. Who belongs where is written by the scene (`startTenantApp`); records
 * are filed through the records API, so what fails is what was served.
 *
 * Spawned servers: every criterion about stored rows runs on SQLite and on
 * PostgreSQL, and one worker keeps one engine in process.
 *
 * The regression boots eight times: the app without the block and with it
 * (-001), the desk open to sign-up, shared by every criterion that needs no
 * other setting, the desk opened by staff, the desk opened by members with a
 * number of organisations per person, and three for the app that gains the
 * block over existing records (-019). The desk opened by members starts again on
 * its database with a full record for each company, for -028 to -033.
 */

// ─── The app ────────────────────────────────────────────────────────────────

const SIGNED_IN = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

const OWNER = 'organization:owner'
const MEMBER = 'organization:member'

/** An endpoint answering whoever holds `role` in the organisation she works in. */
const figuresEndpoint = (name: string, role: string) => ({
  name,
  trigger: {
    type: 'webhook' as const,
    method: 'POST' as const,
    auth: { type: 'session' as const, requiredRole: role },
  },
  actions: [
    {
      name: 'answer',
      type: 'webhook' as const,
      operator: 'response' as const,
      props: { status: 200, body: { figures: name } },
    },
  ],
})

const OWNER_NOTE = 'Your invoices are paid by bank transfer'
const TEAM_NOTE = 'Everyone of the company reads this page'

/**
 * A bookkeeping desk serving companies. Each files its invoices; its record in
 * `customers` holds its legal name and a status only staff set; `contracts` is
 * for its owner; the plans are common to all.
 */
const bookkeepingDesk = (organizations: object = {}): AppEncoded => ({
  name: 'bookkeeping-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    organizations: { table: 'customers', sharedTables: ['plans'], ...organizations },
  },
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'legal_name', type: 'single-line-text' },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: ['pending', 'active', 'refused'],
        },
      ],
      permissions: {
        read: ['admin', MEMBER],
        update: ['admin', OWNER],
        fields: [{ field: 'status', read: ['admin', MEMBER], write: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'plans',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: ['admin'] },
    },
    {
      id: 3,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' },
        { id: 2, name: 'margin', type: 'single-line-text' },
      ],
      permissions: {
        ...SIGNED_IN,
        fields: [{ field: 'margin', read: [OWNER], write: [OWNER] }],
      },
    },
    {
      id: 4,
      name: 'contracts',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: [OWNER], create: [OWNER] },
    },
    {
      id: 5,
      name: 'briefs',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: [MEMBER], create: [MEMBER] },
    },
  ],
  buckets: [
    { name: 'deeds', permissions: { upload: [OWNER], download: [OWNER] } },
    { name: 'scans', permissions: { upload: [MEMBER], download: [MEMBER] } },
  ],
  automations: [figuresEndpoint('owner-figures', OWNER), figuresEndpoint('team-figures', MEMBER)],
  pages: [
    {
      id: 'billing',
      name: 'billing',
      path: '/billing',
      meta: { lang: 'en-GB', title: 'Billing', description: 'What the company owes' },
      access: { require: [OWNER] },
      components: [{ type: 'text', content: 'Payment terms: thirty days' }],
    },
    {
      id: 'team',
      name: 'team',
      path: '/team',
      meta: { lang: 'en-GB', title: 'Team', description: 'The company at work' },
      access: { require: [MEMBER] },
      components: [
        { type: 'text', content: TEAM_NOTE },
        { type: 'text', content: OWNER_NOTE, visibility: { roles: [OWNER] } },
      ],
    },
  ],
})

/** The company's own values, of every kind an opening may be given. */
const COMPANY_FIELDS = [
  {
    id: 3,
    name: 'logo',
    type: 'single-attachment',
    bucket: 'logos',
    allowedFileTypes: ['image/png'],
    maxFileSize: 1000,
  },
  { id: 4, name: 'plan', type: 'relationship', relatedTable: 'plans', relationType: 'many-to-one' },
  {
    id: 5,
    name: 'offer',
    type: 'relationship',
    relatedTable: 'offers',
    relationType: 'many-to-one',
  },
  {
    id: 6,
    name: 'extras',
    type: 'relationship',
    relatedTable: 'offers',
    relationType: 'many-to-many',
    maxLinked: 1,
  },
  { id: 7, name: 'contact', type: 'user' },
  {
    id: 8,
    name: 'services',
    type: 'multi-select',
    options: ['payroll', 'invoicing', 'tax'],
    maxSelections: 2,
  },
  { id: 9, name: 'title', type: 'single-line-text' },
  { id: 10, name: 'slug', type: 'single-line-text' },
  { id: 11, name: 'letterhead', type: 'formula', formula: 'UPPER(legal_name)', resultType: 'text' },
  { id: 12, name: 'size', type: 'single-select', options: ['small', 'large'] },
] as const

/** Only staff open the file of a large company. */
const LARGE_BY_STAFF = 'Our team opens the file of a large company'

const COMPANY_RULES = [
  {
    name: 'large-by-staff',
    kind: 'validate',
    on: ['create'],
    if: { field: 'size', operator: 'eq', value: 'large' },
    require: { field: 'size', operator: 'neq', value: 'large' },
    message: LARGE_BY_STAFF,
    exemptRoles: ['admin'],
  },
] as const

/**
 * The desk whose members open organisations, each described by a full record.
 * `branches` holds the same values, filed through the records API: what it
 * answers is what an opening is compared with. `offers` is common to every
 * company, and only staff read it.
 */
const deskOfOpenings = (): AppEncoded => {
  const desk = bookkeepingDesk({ creation: 'members', sharedTables: ['plans', 'offers'] })
  const [customers, ...others] = desk.tables ?? []
  if (customers === undefined) throw new Error('the desk has a table of customers')
  const fields = [...customers.fields, ...COMPANY_FIELDS]
  return {
    ...desk,
    buckets: [
      ...(desk.buckets ?? []),
      { name: 'logos', permissions: { upload: 'authenticated', download: 'authenticated' } },
    ],
    tables: [
      { ...customers, fields, rules: COMPANY_RULES },
      ...others,
      {
        id: 6,
        name: 'offers',
        fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
        permissions: { read: ['admin'], create: ['admin'] },
      },
      {
        id: 7,
        name: 'branches',
        fields,
        rules: COMPANY_RULES,
        permissions: { read: [MEMBER], create: [MEMBER] },
      },
    ],
  }
}

/** The same desk before it served companies: one app, one organisation, one group. */
const ONE_COMPANY_APP = {
  name: 'bookkeeping-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    groups: [{ name: 'accounts' }],
  },
  tables: [
    {
      id: 3,
      name: 'invoices',
      fields: [{ id: 1, name: 'number', type: 'single-line-text' }],
      permissions: SIGNED_IN,
    },
  ],
} as const satisfies AppEncoded

const ONE_COMPANY_APP_WITH_ORGANIZATIONS = {
  ...ONE_COMPANY_APP,
  auth: { ...ONE_COMPANY_APP.auth, organizations: {} },
} as const satisfies AppEncoded

/**
 * An audit firm: an accountant opens the cases she was given, and that role
 * also lets her read the open notes of the company she works for. `guides` is
 * common to every company, and may be given to somebody too.
 */
const auditDesk = (): AppEncoded => ({
  name: 'audit-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    roles: [{ name: 'accountant' }],
    scopeTables: ['cases', 'guides'],
    organizations: { sharedTables: ['guides'] },
  },
  tables: [
    {
      id: 1,
      name: 'cases',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: { read: ['admin', 'accountant'], create: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'id', operator: 'in', value: '$currentUser.assignments.cases' } },
      },
    },
    {
      id: 2,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'state', type: 'single-select', options: ['open', 'archived'] },
      ],
      permissions: { read: ['admin', 'accountant'], create: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'state', operator: 'eq', value: 'open' } },
      },
    },
    {
      id: 3,
      name: 'guides',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: { read: 'authenticated', create: ['admin'] },
    },
  ],
})

// ─── What the criteria share ────────────────────────────────────────────────

interface Desk {
  readonly scene: TenantScene
  readonly executeQuery: ExecuteQueryFn
}

interface Boots {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ExecuteQueryFn
  readonly dialect: DatabaseDialect
}

/** The one record describing an organisation, as somebody of it reads it. */
const customerRecord = async (request: APIRequestContext) => {
  const { records } = await readJson<{
    readonly records: readonly {
      readonly id: string | number
      readonly fields: { readonly legal_name?: unknown; readonly status?: unknown }
    }[]
  }>(request, '/api/tables/customers/records')
  expect(records, 'one record describes the organisation').toHaveLength(1)
  return records[0]!
}

// ─── The criteria, one helper each, shared by the @spec tests and the regression ──

const ANY = 'any-id-at-all'

/** Every route the contract declares, with a body it would accept. */
const ORGANIZATION_ROUTES: readonly (readonly [
  'get' | 'post' | 'patch' | 'delete',
  string,
  object?,
])[] = [
  ['get', '/api/organizations'],
  ['post', '/api/organizations', { name: 'Menuiserie Aubert' }],
  ['patch', `/api/organizations/${ANY}`, { name: 'Menuiserie Aubert' }],
  ['post', '/api/organizations/active', { organization: ANY }],
  ['get', `/api/organizations/${ANY}/members`],
  ['patch', `/api/organizations/${ANY}/members/${ANY}`, { role: 'owner' }],
  ['delete', `/api/organizations/${ANY}/members/${ANY}`],
  ['post', `/api/organizations/${ANY}/leave`],
  ['get', `/api/organizations/${ANY}/invitations`],
  ['post', `/api/organizations/${ANY}/invitations`, { email: 'a@b.example', role: 'member' }],
  ['delete', `/api/organizations/${ANY}/invitations/${ANY}`],
  ['post', `/api/organizations/invitations/${ANY}/accept`],
  ['get', `/api/organizations/${ANY}/api-keys`],
  ['delete', `/api/organizations/${ANY}/api-keys/${ANY}`],
  ['get', `/api/organizations/${ANY}/export`],
  ['post', `/api/organizations/${ANY}/close`, { name: 'Menuiserie Aubert' }],
  ['get', '/api/admin/organizations'],
]

/** -001: without the block nothing answers and nothing changes; with it, her list does. */
async function expectNothingWithoutTheBlock(
  fx: Boots & {
    readonly request: APIRequestContext
    readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  }
): Promise<void> {
  // GIVEN: an administrator of the desk before it serves companies, in the group "accounts"
  await fx.startServerWithSchema(ONE_COMPANY_APP, { databaseEngine: fx.dialect })
  const { user } = await fx.createAuthenticatedAdmin()
  const grouped = await fx.request.put(`/api/admin/users/${user.id}/groups`, {
    data: { groups: ['accounts'] },
  })
  expect(grouped.status(), await grouped.text()).toBe(200)

  // WHEN: she calls every organisation route
  for (const [method, path, data] of ORGANIZATION_ROUTES) {
    const answer = await fx.request[method](path, data ? { data } : {})
    // THEN: each is an address nobody serves
    expect(answer.status(), `${method} ${path}`).toBe(404)
  }

  // AND: a record is filed and read as before, naming no organisation
  const invoice = await fileRecord(fx.request, 'invoices', { number: 'F-2026-118' })
  const record = await readJson<Record<string, unknown>>(fx.request, invoice)
  expect(record['fields']).toMatchObject({ number: 'F-2026-118' })
  expect(record).not.toHaveProperty('organization')

  // AND: the table holds no column of one, so no statement on it can name one
  const { sql, params } = tablesHolding(fx.dialect, 'organization_id')
  const organized = (await fx.executeQuery(sql, [...params])).rows.map((row) => row['table'])
  expect(organized).not.toContain('invoices')

  // AND: the group is kept where it always was, in the one organisation of the app
  const engine = (name: string) => (fx.dialect === 'sqlite' ? `auth_${name}` : `auth.${name}`)
  const stored = await fx.executeQuery(
    `SELECT o.id AS organization, t.name AS team FROM ${engine('organization')} o ` +
      `LEFT JOIN ${engine('team')} t ON t.organization_id = o.id`
  )
  expect(stored.rows).toEqual([{ organization: 'sovrium-org', team: 'accounts' }])

  // WHEN: the same app declares the block
  await fx.startServerWithSchema(ONE_COMPANY_APP_WITH_ORGANIZATIONS, {
    databaseEngine: fx.dialect,
    freshDatabase: true,
  })
  await fx.createAuthenticatedAdmin()

  // THEN: her list answers, and the app's own organisation is not one of a customer
  expect(await readJson(fx.request, '/api/organizations')).toEqual({
    organizations: [],
    active: null,
    canCreate: true,
  })
}

/** -002: a verified person opens hers and works in it; one who is not verified does not. */
async function expectVerifiedPersonOpensHers({ scene }: Desk): Promise<void> {
  const nadia = await scene.addPerson('nadia')
  const lou = await scene.addPerson('lou', { verified: false })

  // WHEN: Nadia, whose address is verified, opens an organisation
  const atelier = await scene.underTest.openOrganization(nadia, { name: 'Atelier Ferrand' })

  // THEN: she owns it and works in it at once
  expect(await myOrganizations(nadia)).toMatchObject({
    organizations: [{ id: atelier.id, name: 'Atelier Ferrand', role: 'owner' }],
    active: atelier.id,
  })
  await fileRecord(nadia.request, 'invoices', { number: 'AF-001' })
  expect(await listed(nadia.request, 'invoices', 'number')).toEqual(['AF-001'])

  // AND: Lou, whose address is not verified, is refused and nothing is opened
  const refused = await lou.request.post('/api/organizations', { data: { name: 'Studio Lou' } })
  expect(refused.status()).toBe(404)
  expect(await countNamed(scene, 'Studio Lou')).toBe(0)
}

/** -003: a further one goes through staff. */
async function expectFurtherOneGoesThroughStaff({ scene }: Desk): Promise<void> {
  const rosa = await scene.addPerson('rosa')
  const first = await scene.underTest.openOrganization(rosa, { name: 'Imprimerie Rosa' })

  // WHEN: Rosa, who has one, asks for a second
  const refused = await rosa.request.post('/api/organizations', {
    data: { name: 'Reliure Rosa' },
  })

  // THEN: she is refused, told she may not, and nothing is opened
  expect(refused.status()).toBe(404)
  expect((await myOrganizations(rosa)).canCreate).toBe(false)
  expect(await countNamed(scene, 'Reliure Rosa')).toBe(0)

  // AND: an administrator opens it for her, and she owns both
  const second = await scene.underTest.openOrganization(scene.people.admin, {
    name: 'Reliure Rosa',
    owner: rosa.email,
  })
  expect((await myOrganizations(rosa)).organizations).toEqual([
    { id: first.id, name: 'Imprimerie Rosa', role: 'owner' },
    { id: second.id, name: 'Reliure Rosa', role: 'owner' },
  ])
}

/** -004: left to its default, only staff open one. */
async function expectOnlyStaffOpenOne({ scene }: Desk): Promise<void> {
  const { admin, none } = scene.people

  // WHEN: a person of no organisation reads her list and asks for one
  const { canCreate } = await myOrganizations(none)
  const refused = await none.request.post('/api/organizations', {
    data: { name: 'Vergers Morvan' },
  })

  // THEN: she may not, and nothing is opened
  expect(canCreate).toBe(false)
  expect(refused.status()).toBe(404)
  expect(await countNamed(scene, 'Vergers Morvan')).toBe(0)

  // AND: an administrator may, naming the owner by her address
  expect((await myOrganizations(admin)).canCreate).toBe(true)
  const opened = await scene.underTest.openOrganization(admin, {
    name: 'Vergers Morvan',
    owner: none.email,
  })
  expect(await myOrganizations(none)).toMatchObject({
    organizations: [{ id: opened.id, name: 'Vergers Morvan', role: 'owner' }],
  })
}

/** -005: opened by members, a person opens a second one and works in it. */
async function expectMembersOpenAnother({ scene }: Desk): Promise<void> {
  const { ownerA } = scene.people
  await fileRecord(ownerA.request, 'invoices', { number: 'PREMIER-01' })

  // WHEN: a person who has one opens a second
  expect((await myOrganizations(ownerA)).canCreate).toBe(true)
  const second = await scene.underTest.openOrganization(ownerA, { name: 'Holding Aubert' })

  // THEN: she belongs to both and works in the new one
  const mine = await myOrganizations(ownerA)
  expect(mine.organizations.map(({ name }) => name)).toEqual([
    'First Organisation',
    'Holding Aubert',
  ])
  expect(mine.active).toBe(second.id)

  // AND: what she files now is the new one's, beside nothing of the first
  await fileRecord(ownerA.request, 'invoices', { number: 'HOLDING-01' })
  expect(await listed(ownerA.request, 'invoices', 'number')).toEqual(['HOLDING-01'])
}

/** -006: the organisation and the record describing it are born together, or not at all. */
async function expectRecordBornWithIt({ scene }: Desk): Promise<void> {
  const iris = await scene.addPerson('iris')
  const marc = await scene.addPerson('marc')

  // WHEN: Iris opens an organisation, giving its legal name
  const opened = await scene.underTest.openOrganization(iris, {
    name: 'Iris Conseil',
    record: { legal_name: 'Iris Conseil SAS' },
  })

  // THEN: one record describes it, hers to read, holding what she gave
  expect((await customerRecord(iris.request)).fields.legal_name).toBe('Iris Conseil SAS')
  expect(await scene.rows('customers', { organization_id: opened.id })).toHaveLength(1)

  // WHEN: Marc gives a value for the status, which only staff write
  const refused = await marc.request.post('/api/organizations', {
    data: { name: 'Marc Transports', record: { legal_name: 'Marc SARL', status: 'active' } },
  })

  // THEN: he is refused as the records API refuses Iris the same value
  const record = await customerRecord(iris.request)
  const asRecord = await iris.request.patch(`/api/tables/customers/records/${record.id}`, {
    data: { fields: { status: 'active' } },
  })
  expect(asRecord.ok(), 'the records API refuses the status').toBe(false)
  expect(refused.status()).toBe(asRecord.status())

  // AND: neither the organisation nor its record exists
  expect(await countNamed(scene, 'Marc Transports')).toBe(0)
  expect(await scene.rows('customers', { legal_name: 'Marc SARL' })).toHaveLength(0)
  expect((await myOrganizations(marc)).organizations).toEqual([])
}

/** -007: that record is updated like any other, and born and deleted with its organisation only. */
async function expectRecordLivesWithIt({ scene }: Desk): Promise<void> {
  const { admin } = scene.people
  const jeanne = await scene.addPerson('jeanne')
  await scene.underTest.openOrganization(jeanne, {
    name: 'Jeanne Traiteur',
    record: { legal_name: 'Jeanne Traiteur' },
  })
  const path = `/api/tables/customers/records/${(await customerRecord(jeanne.request)).id}`
  const total = (await scene.rows('customers')).length

  // WHEN: the owner corrects the legal name
  const updated = await jeanne.request.patch(path, {
    data: { fields: { legal_name: 'Jeanne Traiteur SARL' } },
  })

  // THEN: the record holds it
  expect(updated.status(), await updated.text()).toBe(200)
  expect((await customerRecord(jeanne.request)).fields.legal_name).toBe('Jeanne Traiteur SARL')

  // AND: creating one, importing one and deleting it answer 404, for her and for staff
  for (const person of [jeanne, admin]) {
    const fields = { legal_name: 'Sans organisation' }
    const created = await person.request.post('/api/tables/customers/records', { data: { fields } })
    expect(created.status(), `${person.name} creates`).toBe(404)
    const imported = await person.request.post('/api/tables/customers/records/import', {
      data: { records: [{ fields }] },
    })
    expect(imported.status(), `${person.name} imports`).toBe(404)
    const deleted = await person.request.delete(path)
    expect(deleted.status(), `${person.name} deletes`).toBe(404)
  }
  expect(await scene.rows('customers')).toHaveLength(total)
  expect((await customerRecord(jeanne.request)).fields.legal_name).toBe('Jeanne Traiteur SARL')
}

/** -008: her list holds hers, and only hers. */
async function expectListHoldsHersOnly({ scene }: Desk): Promise<void> {
  const { a, b } = scene.organizations
  const { admin, both } = scene.people
  await scene.createOrganization('Third Organisation', [[await scene.addPerson('hugo'), 'owner']])

  // WHEN: a person of two organisations out of three reads her list
  // THEN: the two are there with her role in each, and the one she works in
  expect(await myOrganizations(both)).toMatchObject({
    organizations: [
      { id: a.id, name: a.name, role: 'member' },
      { id: b.id, name: b.name, role: 'owner' },
    ],
    active: a.id,
  })

  // AND: an administrator who belongs to none has an empty list there
  expect(await myOrganizations(admin)).toMatchObject({ organizations: [], active: null })
}

/** -009: she switches between hers, and stays where she is when asking for another's. */
async function expectSwitchingChangesWhatSheReads({ scene }: Desk): Promise<void> {
  const { a, b } = scene.organizations
  const lea = await scene.addPerson('lea')
  const omar = await scene.addPerson('omar')
  await scene.addMember(a, lea, 'member')
  await scene.addMember(b, lea, 'owner')
  await scene.workIn(lea, a)
  const third = await scene.createOrganization('Omar Peinture', [[omar, 'owner']])
  await fileRecord(lea.request, 'invoices', { number: 'LEA-IN-A' })

  // WHEN: she chooses the other one and files there
  await scene.underTest.chooseOrganization(lea, b)
  await fileRecord(lea.request, 'invoices', { number: 'LEA-IN-B' })

  // THEN: her next list holds the records of that one only
  const inB = await listed(lea.request, 'invoices', 'number')
  expect(inB).toContain('LEA-IN-B')
  expect(inB).not.toContain('LEA-IN-A')

  // WHEN: she chooses one she does not belong to, and one that does not exist
  const choose = (organization: string) =>
    lea.request.post('/api/organizations/active', { data: { organization } })
  const notHers = await observed(await choose(third.id))
  const unknown = await observed(await choose(crypto.randomUUID()))

  // THEN: the two answers are the same 404, and she still works where she was
  expect(unknown.status).toBe(404)
  expect(notHers).toEqual(unknown)
  expect((await myOrganizations(lea)).active).toBe(b.id)
  expect(await listed(lea.request, 'invoices', 'number')).toContain('LEA-IN-B')
}

/** -010: a person of no organisation reads nothing but what all share. */
async function expectNothingWithoutAnOrganisation({ scene }: Desk): Promise<void> {
  const { admin, none, ownerA } = scene.people
  const invoice = await fileRecord(ownerA.request, 'invoices', { number: 'PRESENT-01' })
  await fileRecord(admin.request, 'plans', { label: 'Essential' })

  // WHEN: she lists the invoices, one of which its organisation reads
  expect(await listed(ownerA.request, 'invoices', 'number')).toContain('PRESENT-01')
  const hers = await listed(none.request, 'invoices', 'number')

  // THEN: her list is empty and the record by its address is not there
  expect(hers).toEqual([])
  expect((await ownerA.request.get(invoice)).status()).toBe(200)
  expect((await none.request.get(invoice)).status()).toBe(404)

  // AND: she reads the shared plans her role opens
  expect(await listed(none.request, 'plans', 'label')).toContain('Essential')
}

/** Call one of the two endpoints. */
const callFigures = (request: APIRequestContext, name: string) =>
  request.post(`/api/automations/${name}/webhook`, { data: {} })

/** File a scanned deed in a bucket. */
const uploadDeed = (request: APIRequestContext, bucket: string) =>
  request.post(`/api/buckets/${bucket}/files`, {
    multipart: {
      file: { name: 'deed.txt', mimeType: 'text/plain', buffer: Buffer.from('Signed in Nantes') },
    },
  })

/** -011: what is opened to the owner, and what is opened to everyone of the organisation. */
async function expectOrganisationRolesOpenEachPlace({ scene }: Desk): Promise<void> {
  const { ownerA, memberA } = scene.people
  const contract = await fileRecord(ownerA.request, 'contracts', { title: 'Lease of the workshop' })
  const brief = await fileRecord(memberA.request, 'briefs', { title: 'Spring campaign' })
  const invoice = await fileRecord(ownerA.request, 'invoices', { number: 'M-77', margin: '31 %' })

  // WHEN: the owner and a member of the same organisation use each place
  // THEN: a table opened to the owner answers her alone, one opened to members answers both
  expect((await ownerA.request.get(contract)).status()).toBe(200)
  expect((await memberA.request.get(contract)).status()).toBe(404)
  expect((await ownerA.request.get(brief)).status()).toBe(200)
  expect((await memberA.request.get(brief)).status()).toBe(200)

  // AND: a field opened to the owner is hers alone
  const read = (request: APIRequestContext) =>
    readJson<{ readonly fields: Readonly<Record<string, unknown>> }>(request, invoice)
  expect((await read(ownerA.request)).fields).toMatchObject({ number: 'M-77', margin: '31 %' })
  const memberFields = (await read(memberA.request)).fields
  expect(memberFields).toMatchObject({ number: 'M-77' })
  expect(memberFields).not.toHaveProperty('margin')

  // AND: so is a page, and a component of a page both open
  expect((await ownerA.request.get('/billing')).status()).toBe(200)
  expect((await memberA.request.get('/billing')).status()).toBe(404)
  const ownerPage = await ownerA.request.get('/team')
  const memberPage = await memberA.request.get('/team')
  expect([ownerPage.status(), memberPage.status()]).toEqual([200, 200])
  expect(await ownerPage.text()).toContain(OWNER_NOTE)
  const memberHtml = await memberPage.text()
  expect(memberHtml).toContain(TEAM_NOTE)
  expect(memberHtml).not.toContain(OWNER_NOTE)

  // AND: so is an endpoint
  expect((await callFigures(ownerA.request, 'owner-figures')).status()).toBe(200)
  expect((await callFigures(memberA.request, 'owner-figures')).status()).toBe(404)
  expect((await callFigures(ownerA.request, 'team-figures')).status()).toBe(200)
  expect((await callFigures(memberA.request, 'team-figures')).status()).toBe(200)

  // AND: so is a bucket
  expect((await uploadDeed(ownerA.request, 'deeds')).ok()).toBe(true)
  expect((await uploadDeed(memberA.request, 'deeds')).status()).toBe(404)
  expect((await uploadDeed(ownerA.request, 'scans')).ok()).toBe(true)
  expect((await uploadDeed(memberA.request, 'scans')).ok()).toBe(true)
}

/** -012: a role is read where she works, never from another organisation. */
async function expectRoleReadWhereSheWorks({ scene }: Desk): Promise<void> {
  const { a, b } = scene.organizations
  const sami = await scene.addPerson('sami')
  await scene.addMember(a, sami, 'member')
  await scene.addMember(b, sami, 'owner')
  await scene.workIn(sami, b)
  const file = () =>
    sami.request.post('/api/tables/contracts/records', { data: { fields: { title: 'Loan' } } })

  // WHEN: he files a contract in the one he owns
  // THEN: he may, and reads it
  expect((await file()).ok(), 'the owner of B files in B').toBe(true)
  expect(await listed(sami.request, 'contracts', 'title')).toContain('Loan')

  // AND: he may do neither in the one he is a member of, nor open the owner's page there
  await scene.underTest.chooseOrganization(sami, a)
  expect((await file()).status()).toBe(404)
  expect((await sami.request.get('/api/tables/contracts/records')).status()).toBe(404)
  expect((await sami.request.get('/billing')).status()).toBe(404)

  // AND: back in his own, the page opens again
  await scene.underTest.chooseOrganization(sami, b)
  expect((await sami.request.get('/billing')).status()).toBe(200)
}

/** -013: the owner renames it, and nobody else does. */
async function expectOnlyItsOwnerRenames({ scene }: Desk): Promise<void> {
  const { ownerB } = scene.people
  const paul = await scene.addPerson('paul')
  const zoe = await scene.addPerson('zoe')
  const garage = await scene.createOrganization('Garage Paul', [
    [paul, 'owner'],
    [zoe, 'member'],
  ])
  const rename = (request: APIRequestContext, name: string) =>
    request.patch(`/api/organizations/${garage.id}`, { data: { name } })

  // WHEN: the owner renames her organisation
  const renamed = await rename(paul.request, 'Garage Paul et Fils')

  // THEN: everyone of it reads the new name
  expect(renamed.status(), await renamed.text()).toBe(200)
  expect((await myOrganizations(zoe)).organizations).toMatchObject([
    { id: garage.id, name: 'Garage Paul et Fils' },
  ])

  // AND: a member of it and the owner of another get 404, and the name stays
  expect((await rename(zoe.request, 'Garage Zoe')).status()).toBe(404)
  expect((await rename(ownerB.request, 'Garage du Nord')).status()).toBe(404)
  expect((await myOrganizations(paul)).organizations).toMatchObject([
    { name: 'Garage Paul et Fils' },
  ])
}

interface StaffList {
  readonly organizations: readonly Readonly<Record<string, unknown>>[]
  readonly total: number
}

/** -014: staff see every organisation; nobody else sees that the list exists. */
async function expectStaffListThemAll({ scene }: Desk): Promise<void> {
  const { admin, memberA, ownerA } = scene.people
  const vera = await scene.addPerson('vera')
  const opened = await scene.underTest.openOrganization(admin, {
    name: 'Zinguerie Vera',
    owner: vera.email,
    record: { legal_name: 'Vera SAS' },
  })
  await scene.createOrganization('Zinguerie Yves', [])
  const list = (query: string) =>
    readJson<StaffList>(admin.request, `/api/admin/organizations?${query}`)

  // WHEN: an administrator looks for one by name
  const found = await list('search=zinguerie%20vera')

  // THEN: it is there with its status, owners, number of people and record
  const [record] = await scene.rows('customers', { organization_id: opened.id })
  expect(found.total).toBe(1)
  expect(found.organizations).toMatchObject([
    {
      id: opened.id,
      name: 'Zinguerie Vera',
      status: 'open',
      memberCount: 1,
      owners: [vera.email],
      closedAt: null,
      recordId: String(record?.['id']),
    },
  ])

  // AND: the list comes a page at a time with the true total, by name
  const first = await list('search=zinguerie&limit=1')
  const second = await list('search=zinguerie&limit=1&offset=1')
  expect([first.total, second.total]).toEqual([2, 2])
  expect([...first.organizations, ...second.organizations].map(({ name }) => name)).toEqual([
    'Zinguerie Vera',
    'Zinguerie Yves',
  ])

  // AND: an owner, a member and a visitor get 404
  for (const request of [ownerA.request, memberA.request, scene.visitor]) {
    expect((await request.get('/api/admin/organizations')).status()).toBe(404)
  }
}

/** -015: a role of the app and a role inside an organisation never give each other. */
async function expectTheTwoRolesNeverMix({ scene }: Desk): Promise<void> {
  const { a } = scene.organizations
  const { admin, ownerA } = scene.people

  // WHEN: the people of an organisation are listed, and the administrator reads her own list
  const people = await membersOf(ownerA, a)

  // THEN: she is not one of them, and belongs to none
  expect(people.map(({ userId }) => userId)).toContain(ownerA.userId)
  expect(people.map(({ userId }) => userId)).not.toContain(admin.userId)
  expect((await myOrganizations(admin)).organizations).toEqual([])

  // AND: the owner of the organisation reaches no administration route
  for (const path of ['/api/admin/users', '/api/admin/audit-log', '/api/admin/organizations']) {
    expect((await admin.request.get(path)).status(), `${path} for staff`).toBe(200)
    expect((await ownerA.request.get(path)).status(), `${path} for an owner`).toBe(404)
  }
}

/** -016: the plugin's own routes are closed. */
async function expectPluginRoutesClosed({ scene }: Desk): Promise<void> {
  const { a } = scene.organizations
  const { memberA, ownerA, none } = scene.people
  const paths = Object.keys(organizationPluginRoutes.routes).filter((path) =>
    path.startsWith('/organization/')
  )
  expect(paths.length, 'the plugin declares its routes').toBeGreaterThan(20)
  const state = async () => [
    await scene.rows('auth.organization'),
    await scene.rows('auth.member'),
    await scene.rows('auth.invitation'),
    await scene.rows('auth.team'),
  ]
  const before = await state()

  // WHEN: the owner calls each of them, with a body that names her own organisation
  const data = {
    name: 'Renamed by the plugin',
    slug: 'renamed-by-the-plugin',
    data: { name: 'Renamed by the plugin' },
    organizationId: a.id,
    organizationSlug: a.id,
    userId: none.userId,
    memberIdOrEmail: memberA.email,
    memberId: memberA.userId,
    email: none.email,
    role: 'owner',
    permissions: { member: ['create'] },
  }
  for (const path of paths) {
    const address = `/api/auth${path}`
    // THEN: each is an address nobody serves
    const posted = await ownerA.request.post(address, { data })
    expect(posted.status(), `POST ${address}`).toBe(404)
    const read = await ownerA.request.get(`${address}?organizationId=${a.id}`)
    expect(read.status(), `GET ${address}`).toBe(404)
  }

  // AND: nothing changed, while the engine's own route answers her
  expect(await state()).toEqual(before)
  expect((await myOrganizations(ownerA)).organizations).toMatchObject([{ id: a.id }])
}

/** -017: her choice outlives her session, as long as she belongs to it. */
async function expectChoiceKeptAcrossSessions({ scene }: Desk): Promise<void> {
  const { a, b } = scene.organizations
  const { ownerB } = scene.people
  const ana = await scene.addPerson('ana')
  await scene.addMember(a, ana, 'member')
  await scene.addMember(b, ana, 'member')
  await scene.workIn(ana, a)
  const signOutAndIn = async () => {
    expect((await ana.request.post('/api/auth/sign-out', { data: {} })).status()).toBe(200)
    const { email, password } = ana
    const back = await ana.request.post('/api/auth/sign-in/email', { data: { email, password } })
    expect(back.status(), await back.text()).toBe(200)
  }

  // WHEN: she chooses the second one, signs out and signs in again
  await scene.underTest.chooseOrganization(ana, b)
  await signOutAndIn()

  // THEN: she works in the one she chose
  expect((await myOrganizations(ana)).active).toBe(b.id)

  // WHEN: she is removed from it, and signs in again
  const removed = await ownerB.request.delete(await membershipPath(ownerB, b, ana))
  expect(removed.ok(), await removed.text()).toBe(true)
  await signOutAndIn()

  // THEN: she works in her first one
  expect(await myOrganizations(ana)).toMatchObject({
    organizations: [{ id: a.id }],
    active: a.id,
  })
}

/** The operator's number of organisations one person may belong to. */
const TWO_PER_PERSON = { AUTH_ORGANIZATIONS_PER_PERSON: '2' }

/** -018: past the operator's number, one more is refused. */
async function expectNumberPerPersonHeld({ scene }: Desk): Promise<void> {
  const noor = await scene.addPerson('noor')
  const open = (name: string) => noor.request.post('/api/organizations', { data: { name } })

  // WHEN: a person opens as many as the operator allows, then one more
  const first = await open('Noor Un')
  const second = await open('Noor Deux')
  const third = await open('Noor Trois')

  // THEN: the first two are hers, the third is refused and does not exist
  expect([first.ok(), second.ok()], await second.text()).toEqual([true, true])
  expect(third.status()).toBe(409)
  expect(await countNamed(scene, 'Noor Trois')).toBe(0)
  expect((await myOrganizations(noor)).organizations.map(({ name }) => name)).toEqual([
    'Noor Deux',
    'Noor Un',
  ])
}

/** -019: an app gaining the block over existing records waits for someone to say whose they are. */
async function expectExistingRecordsAssignedFirst(
  fx: Boots & {
    readonly signUp: ServerFixtures['signUp']
    readonly signIn: ServerFixtures['signIn']
    readonly request: APIRequestContext
    readonly address: (label: string) => string
  }
): Promise<void> {
  // GIVEN: a desk of one company holding three invoices, one of its people its future owner
  const owner = { name: 'Claire Aubert', email: fx.address('claire'), password: 'DeskOfOne2026!' }
  const before = await fx.startServerWithSchema(ONE_COMPANY_APP, {
    databaseEngine: fx.dialect,
    freshDatabase: true,
  })
  await fx.signUp(owner)
  for (const number of ['OLD-1', 'OLD-2', 'OLD-3']) {
    await fileRecord(fx.request, 'invoices', { number })
  }

  // WHEN: the app gains `auth.organizations`
  const restart = () =>
    fx.startServerWithSchema(ONE_COMPANY_APP_WITH_ORGANIZATIONS, {
      databaseEngine: fx.dialect,
      stopPreviousFirst: true,
    })
  const refusal = await restart().then(
    () => 'it started',
    (error: unknown) => String(error)
  )

  // THEN: it does not start, naming the table, how many records and the command
  expect(refusal).toContain('invoices')
  expect(refusal).toMatch(/\b3\b/)
  expect(refusal).toContain('sovrium organizations assign')

  // WHEN: the operator creates the organisation and assigns the records to it
  const organizations = async (...args: readonly string[]) => {
    const { exitCode, stdout, stderr } = await captureCliCommand('organizations', args, {
      env: {
        APP_SCHEMA: JSON.stringify(ONE_COMPANY_APP_WITH_ORGANIZATIONS),
        ...(before.databaseUrl === undefined ? {} : { DATABASE_URL: before.databaseUrl }),
        ...(before.dataDir === undefined ? {} : { SOVRIUM_DATA_DIR: before.dataDir }),
      },
    })
    expect(exitCode, `sovrium organizations ${args[0]}: ${stdout}\n${stderr}`).toBe(0)
  }
  await organizations('create', 'Maison Aubert', '--owner', owner.email)
  const table = fx.dialect === 'sqlite' ? 'auth_organization' : 'auth.organization'
  const found = await fx.executeQuery(`SELECT id FROM ${table} WHERE name = 'Maison Aubert'`)
  await organizations('assign', String(found.rows[0]?.['id']))

  // THEN: the app starts, and its owner reads the three records there
  // Re-boot: the records are assigned now, and the start is what is tested
  await restart()
  await fx.signIn({ email: owner.email, password: owner.password })
  expect((await listed(fx.request, 'invoices', 'number')).toSorted()).toEqual([
    'OLD-1',
    'OLD-2',
    'OLD-3',
  ])
}

/** What she is answered when she opens one record of a table. */
const opened = async (person: ScenePerson, table: string, id: string): Promise<number> =>
  (await person.request.get(`/api/tables/${table}/records/${id}`)).status()

/** A role given on some records of a table, by a statement that names no organisation. */
const grantAccountant = async (
  { scene, executeQuery }: Desk,
  person: ScenePerson,
  tableSlug: string,
  recordIds: readonly string[]
): Promise<void> => {
  await executeQuery(
    userAccessInsert(scene.dialect, {
      userId: person.userId,
      tableSlug,
      recordIds: [...recordIds],
      role: 'accountant',
    })
  )
}

/** -022: a role given before the app served several companies goes where its records go. */
async function expectGrantsAssignedWithTheirRecords(desk: Desk): Promise<void> {
  const { scene, executeQuery } = desk
  const { ownerA, memberA, ownerB, both } = scene.people
  const { a, b } = scene.organizations
  const cases = await fileTwins(scene, 'cases.title', 'Audit')
  const notes = await fileTwins(scene, 'notes.title', 'Memo', { state: 'open' })
  // GIVEN: a case nobody has assigned yet, as each was before the app served
  // companies, and three roles: on it, on a case long gone, on the other company's
  await executeQuery(
    `UPDATE ${tableReference(scene.dialect, 'cases')} SET organization_id = NULL WHERE id = '${cases.a.id}'`
  )
  await grantAccountant(desk, both, 'cases', [cases.a.id])
  await grantAccountant(desk, memberA, 'cases', [MISSING_ID])
  await grantAccountant(desk, ownerB, 'cases', [cases.b.id])

  // WHEN: the operator assigns what has no organisation to the first
  const { databaseUrl, dataDir } = scene.server
  const { exitCode, stdout, stderr } = await captureCliCommand('organizations', ['assign', a.id], {
    env: {
      APP_SCHEMA: JSON.stringify(auditDesk()),
      ...(databaseUrl === undefined ? {} : { DATABASE_URL: databaseUrl }),
      ...(dataDir === undefined ? {} : { SOVRIUM_DATA_DIR: dataDir }),
    },
  })
  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)

  // THEN: each role is filed with its record, and one whose record is gone with the first
  const filedUnder = async () =>
    Object.fromEntries(
      (await scene.rows('system.user_access')).map((row) => [
        String(row['user_id']),
        row['organization_id'],
      ])
    )
  expect(await filedUnder()).toEqual({
    [both.userId]: a.id,
    [memberA.userId]: a.id,
    [ownerB.userId]: b.id,
  })

  // THEN: she opens there what her role opens, and nothing by it in the other company
  expect(await opened(both, 'cases', cases.a.id), 'her case').toBe(200)
  expect(await opened(both, 'notes', notes.a.id), 'a note there').toBe(200)
  await scene.workIn(both, b)
  expect(await opened(both, 'cases', cases.a.id), 'her case, from the other').toBe(404)
  expect(await opened(both, 'notes', notes.b.id), 'a note of the other').toBe(404)
  expect(await opened(ownerB, 'notes', notes.b.id), 'to its own accountant').toBe(200)

  // THEN: the roles go with the company when it is erased
  await scene.underTest.close(ownerA, a)
  await scene.underTest.erase(a)
  expect(await filedUnder()).toEqual({ [ownerB.userId]: b.id })
}

/** -023: a role that names no organisation counts where its records are. */
async function expectUnfiledGrantCountsWhereItsRecordsAre(desk: Desk): Promise<void> {
  const { scene } = desk
  const { both, memberB } = scene.people
  const cases = await fileTwins(scene, 'cases.title', 'Audit')
  const notes = await fileTwins(scene, 'notes.title', 'Memo', { state: 'open' })
  const guide = await scene.seedRecord('guides', { title: 'How to close a year' })
  // GIVEN: one role on a case of the first company, one on a guide common to all
  await grantAccountant(desk, both, 'cases', [cases.a.id])
  await grantAccountant(desk, memberB, 'guides', [String(guide)])

  // WHEN: the first person works in that company
  // THEN: her role opens the case and the notes there
  expect(await opened(both, 'cases', cases.a.id), 'her case').toBe(200)
  expect(await opened(both, 'notes', notes.a.id), 'a note there').toBe(200)

  // WHEN: she works in the other company she belongs to
  // THEN: her role opens nothing there
  await scene.workIn(both, scene.organizations.b)
  expect(await opened(both, 'notes', notes.b.id), 'a note of the other').toBe(404)
  const list = await observed(await both.request.get('/api/tables/notes/records'))
  expect(list.body, 'the notes of the other').not.toContain(notes.b.word)

  // THEN: a role on what every company shares counts wherever its holder works
  expect(await opened(memberB, 'notes', notes.b.id), 'by a role on a shared guide').toBe(200)
}

/** -020: `auth.organizations` that cannot work is refused, each time with the way out. */
async function expectBlockCheckedByValidate(): Promise<void> {
  const desk = bookkeepingDesk()

  // WHEN: each app is validated
  // THEN: the desk as written is accepted, and each mistake is refused with what to do
  await expectAcceptedByValidate(desk)
  await expectRefusedByValidate(
    bookkeepingDesk({ table: 'companies' }),
    ['auth.organizations.table', 'companies', 'Name one of its tables'],
    'a table the app lacks'
  )
  await expectRefusedByValidate(
    bookkeepingDesk({ sharedTables: ['plans', 'plans'] }),
    ['sharedTables', 'plans'],
    'a table shared twice'
  )
  await expectRefusedByValidate(
    bookkeepingDesk({ sharedTables: ['plans', 'customers'] }),
    ['auth.organizations.table', 'customers', 'take it out of sharedTables'],
    'sharing the table that describes the organisations'
  )
  await expectRefusedByValidate(
    { ...desk, auth: { ...bookkeepingDesk({ creation: 'sign-up' }).auth, allowSignUp: false } },
    ['creation', 'sign-up', 'allowSignUp'],
    'opening one at sign-up in an app closed to sign-up'
  )
}

/** The desk whose customers must have a legal name, `status` changed. */
const deskRequiring = (organizations: object, status: object): AppEncoded => {
  const app = bookkeepingDesk(organizations)
  const changes: Readonly<Record<string, object>> = { legal_name: { required: true }, status }
  return {
    ...app,
    tables: app.tables!.map((table) =>
      table.name === 'customers'
        ? {
            ...table,
            fields: table.fields.map((field) => ({ ...field, ...changes[field.name] })),
          }
        : table
    ),
  } as unknown as AppEncoded
}

/** What `sovrium validate` says of the table that describes the organisations. */
const warnedOfCustomers = async (app: AppEncoded, label: string) =>
  (await expectAcceptedByValidate(app, label)).filter((line) => line.includes('customers'))

/** -034: a field the record of an organisation requires, and whoever opens one may not write. */
async function expectFieldNobodyMaySetWarned(): Promise<void> {
  // WHEN: only staff open one, the field has a default, or it may stay empty
  // THEN: nothing is said of it, nor of the name its owner may write
  const required = { required: true }
  expect(await warnedOfCustomers(deskRequiring({}, required), 'opened by staff')).toEqual([])
  expect(
    await warnedOfCustomers(
      deskRequiring({ creation: 'members' }, { required: true, default: 'pending' }),
      'a default'
    )
  ).toEqual([])
  expect(
    await warnedOfCustomers(deskRequiring({ creation: 'members' }, {}), 'may stay empty')
  ).toEqual([])

  // WHEN: the people of the app open theirs, and only staff may write the field
  // THEN: the app is accepted, and one warning names the field and the three ways out
  for (const creation of ['sign-up', 'members']) {
    const said = await warnedOfCustomers(deskRequiring({ creation }, required), creation)
    expect(said, creation).toHaveLength(1)
    for (const word of ['status', 'default', 'optional', OWNER]) {
      expect(said[0], creation).toContain(word)
    }
    expect(said[0], 'the field she may write').not.toContain('legal_name')
  }
}

/** The one-company app, its invoices filed by whoever holds `entry`. */
const invoicesFiledBy = (entry: string, organizations?: object) => ({
  ...ONE_COMPANY_APP,
  auth: { ...ONE_COMPANY_APP.auth, ...(organizations ? { organizations } : {}) },
  tables: [
    { ...ONE_COMPANY_APP.tables[0], permissions: { read: 'authenticated', create: [entry] } },
  ],
})

/** -021: only the two roles exist, and only where organisations do. */
async function expectOrganisationRolesCheckedByValidate(): Promise<void> {
  // WHEN: each app is validated
  // THEN: the two roles are accepted, any other is refused, and so are both without the block
  await expectAcceptedByValidate(invoicesFiledBy(OWNER, {}))
  await expectRefusedByValidate(
    invoicesFiledBy('organization:billing', {}),
    ['invoices', 'organization:billing', OWNER],
    'a role no organisation has'
  )
  for (const entry of [OWNER, MEMBER]) {
    await expectRefusedByValidate(
      invoicesFiledBy(entry),
      ['invoices', entry, 'auth.organizations'],
      `${entry} in an app without the block`
    )
  }
}

const signedInPage = (name: string, title: string, components: readonly object[]) => ({
  id: name,
  name,
  path: `/${name}`,
  meta: { lang: 'en-GB', title, description: `${title} of the company` },
  access: 'authenticated',
  components: [{ type: 'text', element: 'h1', content: title }, ...components],
})

const linkTo = (href: string, content: string) => ({ type: 'link', props: { href }, content })

const listOf = (table: string, field: string) => ({
  type: 'list',
  props: { 'data-testid': `${table}-list` },
  dataSource: { table },
  children: [{ type: 'text', content: `$record.${field}` }],
})

/** Added to the desk: a page to file an invoice from, and two listing what is filed. */
const FILING_PAGES = [
  signedInPage('filing', 'Filing', [{ type: 'form', formRef: 'new-invoice' }]),
  signedInPage('ledger', 'Ledger', [
    listOf('invoices', 'number'),
    linkTo('/dossiers', 'Open the dossiers'),
  ]),
  signedInPage('dossiers', 'Dossiers', [
    listOf('briefs', 'title'),
    linkTo('/ledger', 'Open the ledger'),
  ]),
] as unknown as NonNullable<AppEncoded['pages']>

const deskWithPages = (): AppEncoded => {
  const desk = bookkeepingDesk()
  return {
    ...desk,
    forms: [
      {
        id: 1,
        name: 'new-invoice',
        title: 'New invoice',
        access: { require: 'authenticated' },
        submitTo: { table: 'invoices' },
        fields: [{ kind: 'table-field', column: 'number', label: 'Invoice number' }],
      },
    ],
    pages: [...desk.pages!, ...FILING_PAGES],
  }
}

/** She chooses an organisation in another tab: the same browser, the same session. */
const chooseInAnotherTab = async (
  page: Page,
  { id }: TenantScene['organizations']['a']
): Promise<void> => {
  const chosen = await page.request.post(new URL('/api/organizations/active', page.url()).href, {
    data: { organization: id },
  })
  expect(chosen.status(), await chosen.text()).toBe(200)
}

/** -024: what she sends from a page drawn before the switch is filed nowhere. */
async function expectStalePageFilesNothing({ scene }: Desk, page: Page): Promise<void> {
  const { both } = scene.people
  const { a, b } = scene.organizations
  await scene.workIn(both, a)
  await scene.showPageAs(both)
  const number = page.getByLabel('Invoice number')
  const filed = (value: string) => scene.rows('invoices', { number: value })
  const send = async (value: string) => {
    await number.fill(value)
    const answered = page.waitForResponse(
      (answer) => new URL(answer.url()).pathname === '/api/forms/new-invoice/submissions'
    )
    await page.getByRole('button', { name: 'Submit' }).click()
    return (await answered).status()
  }

  // GIVEN (control): what she sends from it is filed in the first
  await page.goto('/filing')
  expect(await send('AUBERT-01')).toBe(201)
  expect(await filed('AUBERT-01')).toMatchObject([{ organization_id: a.id }])

  // WHEN: the page is open on the first, and she chooses the second in another tab
  await page.goto('/filing')
  await expect(page.getByText(b.name)).toHaveCount(0)
  await chooseInAnotherTab(page, b)

  // THEN: the invoice is refused and stored in neither, and the page says where she works now
  expect(await send('AUBERT-02')).toBe(409)
  expect(await filed('AUBERT-02')).toEqual([])
  await expect(number).toHaveValue('AUBERT-02')
  await expect(page.getByText(b.name).first()).toBeVisible()

  // AND: from the page opened again, it is filed in the second
  await page.goto('/filing')
  expect(await send('AUBERT-02')).toBe(201)
  expect(await filed('AUBERT-02')).toMatchObject([{ organization_id: b.id }])
}

/** -027: a page whose scripts never ran files nothing either, and comes back with what she typed. */
async function expectUnscriptedPageFilesNothing(
  { scene }: Desk,
  page: Page,
  browser: Browser
): Promise<void> {
  const { both } = scene.people
  const { a, b } = scene.organizations
  await scene.workIn(both, a)
  await scene.showPageAs(both)
  await page.goto('/filing')
  const plain = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  })
  try {
    const drawn = await plain.newPage()
    const number = drawn.getByRole('textbox', { name: 'Invoice number' })
    const filed = (value: string) => scene.rows('invoices', { number: value })
    const send = async (value: string): Promise<void> => {
      await number.fill(value)
      await Promise.all([
        drawn.waitForEvent('load'),
        drawn.getByRole('button', { name: 'Submit' }).click(),
      ])
    }

    // GIVEN (control): what she sends from it is filed in the first
    await drawn.goto('/filing')
    await send('AUBERT-11')
    expect(await filed('AUBERT-11')).toMatchObject([{ organization_id: a.id }])

    // WHEN: the page is open on the first, and she chooses the second in another tab
    await drawn.goto('/filing')
    await expect(drawn.getByText(b.name)).toHaveCount(0)
    await chooseInAnotherTab(page, b)
    await send('AUBERT-12')

    // THEN: the invoice is stored in neither, and the page comes back with it, naming the second
    expect(await filed('AUBERT-12'), 'sent from the page of the first').toEqual([])
    await expect(number).toHaveValue('AUBERT-12')
    await expect(drawn.getByText(b.name).first()).toBeVisible()

    // AND: sent again from the page that came back, it is filed in the second
    await send('AUBERT-12')
    expect(await filed('AUBERT-12')).toMatchObject([{ organization_id: b.id }])
  } finally {
    await plain.close()
  }
}

/** -025: no page of the first is shown again once she works in the second. */
async function expectNextPageOfTheChosen({ scene }: Desk, page: Page): Promise<void> {
  const { both, ownerA, ownerB } = scene.people
  const { a, b } = scene.organizations
  for (const [owner, word] of [
    [ownerA, 'AUBERT'],
    [ownerB, 'BRUNEL'],
  ] as const) {
    await fileRecord(owner.request, 'invoices', { number: `${word}-INVOICE` })
    await fileRecord(owner.request, 'briefs', { title: `${word}-DOSSIER` })
  }
  await scene.workIn(both, a)
  await scene.showPageAs(both)
  const invoices = page.getByTestId('invoices-list')
  const dossiers = page.getByTestId('briefs-list')

  // GIVEN: she has read both pages in the first, and stands on the ledger
  await page.goto('/ledger')
  await expect(invoices).toContainText('AUBERT-INVOICE')
  await page.getByRole('link', { name: 'Open the dossiers' }).click()
  await expect(dossiers).toContainText('AUBERT-DOSSIER')
  await page.getByRole('link', { name: 'Open the ledger' }).click()
  await expect(invoices).toContainText('AUBERT-INVOICE')

  // WHEN: she chooses the second in another tab, and follows a link to a page already read
  await chooseInAnotherTab(page, b)
  await page.getByRole('link', { name: 'Open the dossiers' }).click()

  // THEN: it shows the second's records, and so does the ledger she comes back to
  await expect(dossiers).toContainText('BRUNEL-DOSSIER')
  await expect(dossiers).not.toContainText('AUBERT')
  await page.getByRole('link', { name: 'Open the ledger' }).click()
  await expect(invoices).toContainText('BRUNEL-INVOICE')
  await expect(invoices).not.toContainText('AUBERT')
}

/** The desk whose members open organisations, and may sign in with a key. */
const deskWithKeys = (): AppEncoded => {
  const desk = bookkeepingDesk({ creation: 'members' })
  return { ...desk, auth: { ...desk.auth!, apiKeys: true } }
}

/** -026: a key learns of no organisation beside the one it works in, and opens none. */
async function expectKeysKeepToTheirOrganisation({ scene }: Desk): Promise<void> {
  const { both } = scene.people
  const { a, b } = scene.organizations
  await scene.workIn(both, a)
  const keys = {
    'a key for one organisation': await scene.underTest.mintKey(both, { organization: a.id }),
    'a key naming none': await scene.underTest.mintKey(both),
  }
  // GIVEN (control): she lists both, and her key reads the plans all share
  expect((await myOrganizations(both)).organizations.map(({ id }) => id).toSorted()).toEqual(
    [a.id, b.id].toSorted()
  )
  for (const [which, { request }] of Object.entries(keys)) {
    expect((await request.get('/api/tables/plans/records')).status(), which).toBe(200)

    // WHEN: each key lists her organisations, then opens one
    const list = await observed(await request.get('/api/organizations'))
    const opened = await request.post('/api/organizations', { data: { name: `By ${which}` } })

    // THEN: both answer 404, name no organisation, and nothing was opened
    expect(list.status, which).toBe(404)
    expect(list.body, which).not.toContain(b.name)
    expect(opened.status(), `${which}: ${await opened.text()}`).toBe(404)
    expect(await scene.rows('auth.organization', { name: `By ${which}` }), which).toEqual([])
  }

  // AND: she opens one herself
  await scene.underTest.openOrganization(both, { name: 'Aubert Conseil' })
  expect((await myOrganizations(both)).organizations.map(({ name }) => name)).toContain(
    'Aubert Conseil'
  )
}

/** -035: a key renames nothing, not even the organisation it was made for. */
async function expectNoKeyRenames({ scene }: Desk): Promise<void> {
  const paul = await scene.addPerson('paul-keyed')
  const garage = await scene.createOrganization('Garage Paul', [[paul, 'owner']])
  await scene.workIn(paul, garage)
  const rename = (request: APIRequestContext, name: string) =>
    request.patch(`/api/organizations/${garage.id}`, { data: { name } })
  const names = async () => (await myOrganizations(paul)).organizations.map(({ name }) => name)

  // WHEN: the unlimited key of its owner, made for it, and her read-only one rename it
  const keys = {
    'an unlimited key': await scene.underTest.mintKey(paul, { organization: garage.id }),
    'a read-only key': await scene.underTest.mintKey(paul, {
      organization: garage.id,
      access: 'read',
    }),
  }
  for (const [which, { request }] of Object.entries(keys)) {
    // GIVEN (control): the key works
    expect((await request.get('/api/tables/plans/records')).status(), which).toBe(200)
    const refused = await rename(request, `Garage by ${which}`)

    // THEN: it answers 404, and the name stays
    expect(refused.status(), `${which}: ${await refused.text()}`).toBe(404)
    expect(await names(), which).toEqual(['Garage Paul'])
  }

  // AND: she renames it herself
  const renamed = await rename(paul.request, 'Garage Paul et Fils')
  expect(renamed.status(), await renamed.text()).toBe(200)
  expect(await names()).toEqual(['Garage Paul et Fils'])
}

// ─── What an opening may hold ───────────────────────────────────────────────

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

/** A key no file was ever stored at. */
const NO_SUCH_FILE = '00000000-0000-4000-8000-000000000000-logo.png'

const logoAt = (key: string) => `/api/buckets/logos/files/${key}`

/** Send a logo to the store before any record names it, as a form does. */
const uploadLogo = async (
  { request }: ScenePerson,
  file: { readonly name: string; readonly mimeType: string; readonly buffer: Buffer } = {
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: PNG,
  }
): Promise<string> => {
  const sent = await request.post('/api/buckets/logos/files', { multipart: { file } })
  const text = await sent.text()
  expect(sent.ok(), `sending ${file.name}: ${text}`).toBe(true)
  return (JSON.parse(text) as { readonly key: string }).key
}

const downloads = async ({ request }: ScenePerson, key: string): Promise<number> =>
  (await request.get(logoAt(key))).status()

type Values = Readonly<Record<string, unknown>>

/** Open one, whatever is answered; its record carries its name as the legal name. */
const openWith = (person: ScenePerson, name: string, record: Values, owner?: ScenePerson) =>
  person.request.post('/api/organizations', {
    data: {
      name,
      record: { legal_name: name, ...record },
      ...(owner === undefined ? {} : { owner: owner.email }),
    },
  })

/** What the records API answers the same values, on a table of the same fields. */
const answeredAsRecord = async (person: ScenePerson, name: string, record: Values) =>
  observed(
    await person.request.post('/api/tables/branches/records', {
      data: { fields: { legal_name: name, ...record } },
    })
  )

/** The one 400 for a file its writer may not name, whether it exists or not. */
const fileRefusal = async (person: ScenePerson) => {
  const refusal = await answeredAsRecord(person, 'A branch', { logo: NO_SUCH_FILE })
  expect(refusal.status, refusal.body).toBe(400)
  expect(refusal.body).toContain('Attachment must reference a file')
  return refusal
}

/** An opening is refused with this answer, and there is no organisation, membership nor record. */
const expectNothingOpened = async (
  scene: TenantScene,
  opening: {
    readonly by: ScenePerson
    readonly name: string
    readonly record: Values
    readonly owner?: ScenePerson
  },
  refusal: { readonly status: number; readonly body: string },
  label: string
): Promise<void> => {
  const { by, name, record, owner = by } = opening
  const belongsTo = async () => (await scene.rows('auth.member', { user_id: owner.userId })).length
  const before = await belongsTo()
  const answer = await openWith(by, name, record, opening.owner)
  expect(await observed(answer), label).toEqual(refusal)
  expect(await countNamed(scene, name), `${label}: no organisation`).toBe(0)
  expect(await belongsTo(), `${label}: no membership`).toBe(before)
  expect(await scene.rows('customers', { legal_name: name }), `${label}: no record`).toEqual([])
}

/** Open one that is accepted, and give it back with the values of its record. */
const openAccepted = async (
  scene: TenantScene,
  { by, name, record, owner }: Parameters<typeof expectNothingOpened>[1]
) => {
  const answer = await openWith(by, name, record, owner)
  const text = await answer.text()
  expect(answer.status(), `${name}: ${text}`).toBe(201)
  const { organization } = JSON.parse(text) as {
    readonly organization: { readonly id: string; readonly name: string }
  }
  const [stored] = await scene.rows('customers', { organization_id: organization.id })
  expect(stored, `the record of ${name}`).toBeDefined()
  return { organization, stored: stored ?? {} }
}

/** -028: the files an opening names are the opener's own, and become the organisation's. */
async function expectOpenerNamesHerOwnFile({ scene }: Desk): Promise<void> {
  const { ownerA, admin } = scene.people
  const iris = await scene.addPerson('iris-logo')
  const lou = await scene.addPerson('lou-logo')
  const refusal = await fileRefusal(ownerA)
  const hers = await uploadLogo(iris)

  // WHEN: she names a file of nobody she knows, one of a company, one of staff, one there is not
  // THEN: each gets the one answer of an ordinary create, and nothing is opened
  for (const [whose, key] of [
    ['a file of another person', await uploadLogo(lou)],
    ['a file of another organisation', await uploadLogo(ownerA)],
    ['a file of staff', await uploadLogo(admin)],
    ['a file nobody sent', NO_SUCH_FILE],
  ] as const) {
    const opening = { by: iris, name: 'Iris Reliure', record: { logo: key } }
    await expectNothingOpened(scene, opening, refusal, whose)
  }

  // WHEN: she names the one she sent
  const { organization, stored } = await openAccepted(scene, {
    by: iris,
    name: 'Iris Reliure',
    record: { logo: hers },
  })

  // THEN: her record holds it, and she and her colleague download it, and nobody else
  expect(stored['logo']).toBe(hers)
  const marc = await scene.addPerson('marc-logo')
  await scene.addMember(organization, marc, 'member')
  await scene.workIn(marc, organization)
  expect(await downloads(iris, hers), 'its owner').toBe(200)
  expect(await downloads(marc, hers), 'her colleague').toBe(200)
  expect(await downloads(ownerA, hers), 'somebody of another organisation').toBe(404)
}

/** -029: working in one already, she gives the next the file she has just sent. */
async function expectFileFollowsHerToTheNext({ scene }: Desk): Promise<void> {
  const noor = await scene.addPerson('noor-logo')
  const { organization: first } = await openAccepted(scene, {
    by: noor,
    name: 'Noor Studio',
    record: {},
  })
  const used = await uploadLogo(noor)
  await fileRecord(noor.request, 'branches', { legal_name: 'Noor Studio Lyon', logo: used })
  const justSent = await uploadLogo(noor)

  // WHEN: she opens another with the logo a record of the first holds
  // THEN: it is refused as any file she may not name, and the first keeps it
  const opening = { by: noor, name: 'Noor Atelier', record: { logo: used } }
  await expectNothingOpened(scene, opening, await fileRefusal(noor), 'a file the first uses')
  expect(await downloads(noor, used), 'the first keeps its logo').toBe(200)

  // WHEN: she opens it with the one she has just sent
  const { stored } = await openAccepted(scene, { ...opening, record: { logo: justSent } })

  // THEN: the file is the second's, and no longer the first's
  expect(stored['logo']).toBe(justSent)
  expect(await downloads(noor, justSent), 'from the second').toBe(200)
  expect(await downloads(noor, used), 'the logo of the first, from the second').toBe(404)
  await scene.underTest.chooseOrganization(noor, first)
  expect(await downloads(noor, justSent), 'from the first').toBe(404)
}

/** -030: staff opening one for somebody are the ones judged. */
async function expectStaffJudgedThemselves({ scene }: Desk): Promise<void> {
  const { ownerA, admin } = scene.people
  const kay = await scene.addPerson('kay-logo')
  const mina = await scene.addPerson('mina-logo')
  const refusal = await fileRefusal(ownerA)

  // WHEN: staff name a file of another organisation, which they read, then one nobody sent
  // THEN: both are refused, and the customer has nothing
  const theirs = await uploadLogo(ownerA)
  expect(await downloads(admin, theirs), 'staff read it').toBe(200)
  for (const [whose, key] of [
    ['a file of another organisation', theirs],
    ['a file nobody sent', NO_SUCH_FILE],
  ] as const) {
    const opening = { by: admin, owner: kay, name: 'Kay Cartage', record: { logo: key } }
    await expectNothingOpened(scene, opening, refusal, whose)
  }

  // WHEN: staff name the logo its owner sent before she belonged anywhere, then one of their own
  // THEN: each belongs to the organisation opened, and its owner downloads it
  for (const [owner, sender, name] of [
    [kay, kay, 'Kay Cartage'],
    [mina, admin, 'Mina Poterie'],
  ] as const) {
    const key = await uploadLogo(sender)
    const { stored } = await openAccepted(scene, { by: admin, owner, name, record: { logo: key } })
    expect(stored['logo'], name).toBe(key)
    expect(await downloads(owner, key), `${name}, its owner`).toBe(200)
  }

  // WHEN: a customer opens the file of a large company, which only staff may, then staff do
  // THEN: she is refused with the words of the rule, and they are not
  const zoe = await scene.addPerson('zoe-large')
  const large = { name: 'Zoe Navale', record: { size: 'large' } }
  const byRule = await answeredAsRecord(ownerA, 'A branch', large.record)
  expect(byRule.body).toContain(LARGE_BY_STAFF)
  await expectNothingOpened(scene, { by: zoe, ...large }, byRule, 'a rule binding her')
  const { stored } = await openAccepted(scene, { by: admin, owner: zoe, ...large })
  expect(stored['size']).toBe('large')
}

/** -031: a link or a person she may not name answers as one that does not exist. */
async function expectOpenerNamesWhatSheReads({ scene }: Desk): Promise<void> {
  const { ownerA, admin } = scene.people
  const ines = await scene.addPerson('ines-links')
  const offer = await scene.seedRecord('offers', { label: 'Founders price, forty per cent off' })
  const plan = await scene.seedRecord('plans', { label: 'Monthly' })

  // WHEN: she links an offer only staff read, or names somebody of staff as her contact
  // THEN: each is refused as an id nothing has, and nothing is opened
  for (const [what, field, named, missing] of [
    ['an offer', 'offer', String(offer), MISSING_ID],
    ['a list of offers', 'extras', [String(offer)], [MISSING_ID]],
    ['an account of staff', 'contact', admin.userId, 'nobody-has-this-id'],
  ] as const) {
    const asMissing = await answeredAsRecord(ownerA, 'A branch', { [field]: missing })
    expect(asMissing.status, `${what} nobody has: ${asMissing.body}`).toBe(400)
    const opening = { by: ines, name: 'Ines Voiles', record: { [field]: named } }
    await expectNothingOpened(scene, opening, asMissing, what)
  }

  // WHEN: she links a plan everybody reads and names herself
  const own = await openAccepted(scene, {
    by: ines,
    name: 'Ines Voiles',
    record: { plan: String(plan), contact: ines.userId },
  })

  // THEN: her record holds both
  expect(String(own.stored['plan'])).toBe(String(plan))
  expect(own.stored['contact']).toBe(ines.userId)

  // AND: staff who open one name one of theirs, and an offer they read
  const paul = await scene.addPerson('paul-links')
  const byStaff = await openAccepted(scene, {
    by: admin,
    owner: paul,
    name: 'Paul Ferronnerie',
    record: { offer: String(offer), contact: admin.userId },
  })
  expect(byStaff.stored['contact']).toBe(admin.userId)
  expect(String(byStaff.stored['offer'])).toBe(String(offer))
}

/** -032: every other value is held to the rules of its field. */
async function expectOpeningHeldToFieldRules({ scene }: Desk): Promise<void> {
  const { ownerA } = scene.people
  const remi = await scene.addPerson('remi-rules')
  const offers = [
    String(await scene.seedRecord('offers', { label: 'Spring' })),
    String(await scene.seedRecord('offers', { label: 'Autumn' })),
  ]
  const letter = { name: 'letter.txt', mimeType: 'text/plain', buffer: Buffer.from('Dear all') }
  const heavy = {
    name: 'poster.png',
    mimeType: 'image/png',
    buffer: Buffer.concat([PNG, Buffer.alloc(2000)]),
  }
  const refused: readonly (readonly [
    what: string,
    status: number,
    valuesOf: (sender: ScenePerson) => Promise<Values>,
  ])[] = [
    ['an option the field does not list', 422, async () => ({ services: ['audit'] })],
    ['a choice too many', 400, async () => ({ services: ['payroll', 'invoicing', 'tax'] })],
    ['one option of a single choice', 422, async () => ({ size: 'medium' })],
    ['a link too many', 400, async () => ({ extras: offers })],
    ['a malformed slug', 422, async () => ({ slug: 'Remi & Fils' })],
    ['a computed field', 400, async () => ({ letterhead: 'REMI' })],
    ['a file of another type', 400, async (by) => ({ logo: await uploadLogo(by, letter) })],
    ['a file too heavy', 400, async (by) => ({ logo: await uploadLogo(by, heavy) })],
  ]

  // WHEN: the same value is given to an ordinary create, then to an opening
  // THEN: both are refused with one status and one body, and nothing is opened
  for (const [what, status, valuesOf] of refused) {
    const asRecord = await answeredAsRecord(ownerA, 'A branch', await valuesOf(ownerA))
    expect(asRecord.status, `${what}: ${asRecord.body}`).toBe(status)
    const opening = { by: remi, name: 'Remi Charpente', record: await valuesOf(remi) }
    await expectNothingOpened(scene, opening, asRecord, what)
  }

  // AND: values the fields take are stored as given
  const { stored } = await openAccepted(scene, {
    by: remi,
    name: 'Remi Charpente',
    record: { size: 'small', slug: 'remi-charpente' },
  })
  expect([stored['size'], stored['slug']]).toEqual(['small', 'remi-charpente'])
}

/** -033: what an ordinary create does to a value, an opening does too. */
async function expectOpeningStoresAsACreate({ scene }: Desk): Promise<void> {
  const sana = await scene.addPerson('sana-inline')
  const tess = await scene.addPerson('tess-inline')
  const logo = { name: 'sana.png', content: PNG.toString('base64') }

  // WHEN: she sends her logo inside the opening, with a title and no slug
  const { stored } = await openAccepted(scene, {
    by: sana,
    name: 'Sana Verrerie',
    record: { title: 'Sana Verrerie', logo },
  })

  // THEN: the record names a stored file she downloads, and its slug is made from the title
  expect(typeof stored['logo'], 'the key of a file, not its content').toBe('string')
  expect(String(stored['logo'])).not.toContain(logo.content)
  expect(await downloads(sana, String(stored['logo']))).toBe(200)
  expect(stored['slug']).toBe('sana-verrerie')

  // WHEN: an opening carrying a file is refused by a rule of the table
  const files = async () => (await scene.rows('system.file_storage_metadata')).length
  const before = await files()
  const refused = await openWith(tess, 'Tess Marine', { logo, size: 'large' })

  // THEN: nothing is opened, and the file it carried is not kept
  expect(refused.status(), await refused.text()).toBe(400)
  expect(await countNamed(scene, 'Tess Marine')).toBe(0)
  expect(await files(), 'no file is left behind').toBe(before)
}

// ─── The specs ──────────────────────────────────────────────────────────────

test.describe('US-AUTH-TENANT-ORGANIZATIONS: One app serves many customers, each in its own organisation', () => {
  eachDialect('Stored rows', (dialect) => {
    test(
      'API-AUTH-TENANT-ORGANIZATIONS-001: should answer 404 on every organisation route and change nothing in an app without the block, and answer her list in the same app with it',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedAdmin }) => {
        // GIVEN: an app without `auth.organizations`, its administrator and one group
        // WHEN: she calls every organisation route, files a record, then the block is declared
        // THEN: nothing answers and nothing is stored before; her list answers after
        await expectNothingWithoutTheBlock({
          startServerWithSchema,
          executeQuery,
          request,
          createAuthenticatedAdmin,
          dialect,
        })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-006: should create the one record describing the organisation with it, and neither when a value is refused',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: the desk open to sign-up, whose customers table says which fields staff write
        const app = bookkeepingDesk({ creation: 'sign-up' })
        const scene = await startTenantApp(app, { databaseEngine: dialect, people: [] })

        // WHEN: one person opens an organisation with a legal name, another with a status
        // THEN: the first has its record, the second neither organisation nor record
        await expectRecordBornWithIt({ scene, executeQuery })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-009: should serve the records of the organisation she chose, and leave her where she was when it is not one of hers',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: a person of two organisations, and a third she does not belong to
        const app = bookkeepingDesk()
        const scene = await startTenantApp(app, { databaseEngine: dialect, people: [] })

        // WHEN: she chooses her other one, then the third, then one that does not exist
        // THEN: she reads the other one's records, and the two refusals are the same 404
        await expectSwitchingChangesWhatSheReads({ scene, executeQuery })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-010: should serve a person of no organisation no customer record, and the shared table her role opens',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: an invoice of the first organisation, a shared plan, and a person of none
        const scene = await startTenantApp(bookkeepingDesk(), {
          databaseEngine: dialect,
          people: ['ownerA', 'none', 'admin'],
        })

        // WHEN: she lists the invoices, asks for that one, and lists the plans
        // THEN: nothing, 404, and the plan
        await expectNothingWithoutAnOrganisation({ scene, executeQuery })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-019: should not start over records of no organisation, naming the table, their number and the command, and start once they are assigned',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startServerWithSchema, executeQuery, request, signUp, signIn, mailpit }) => {
        // GIVEN: an app without the block holding three records
        // WHEN: it gains the block, before and after the records are assigned
        // THEN: it does not start and says why, then starts and serves them to their owner
        await expectExistingRecordsAssignedFirst({
          startServerWithSchema,
          executeQuery,
          request,
          signUp,
          signIn,
          address: (label) => mailpit.email(label),
          dialect,
        })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-022: should file the access grants with the earlier records assigned, so a role counts in no other organisation of its holder and goes with the erasure',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: a case of no organisation, given to a person who belongs to both
        const scene = await startTenantApp(auditDesk(), {
          databaseEngine: dialect,
          people: ['ownerA', 'memberA', 'ownerB', 'both'],
        })

        // WHEN: the operator assigns the case to the first, then erases that one
        // THEN: her role is filed there, opens nothing in the second, and is erased with it
        await expectGrantsAssignedWithTheirRecords({ scene, executeQuery })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-023: should count a grant that names no organisation only where its records are, and everywhere when they are shared',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: a role on a case of the first organisation, held by a person of both
        const scene = await startTenantApp(auditDesk(), {
          databaseEngine: dialect,
          people: ['both', 'memberB'],
        })

        // WHEN: she works in the first, then in the second
        // THEN: it opens the notes of the first only, and one on a shared guide opens the second's
        await expectUnfiledGrantCountsWhereItsRecordsAre({ scene, executeQuery })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-028: should open an organisation with a file she uploaded, which belongs to the new organisation, and refuse a file of another person, of another organisation or of staff',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: people who each sent a logo, staff and another organisation included
        const scene = await startTenantApp(deskOfOpenings(), {
          databaseEngine: dialect,
          people: ['ownerA', 'admin'],
        })

        // WHEN: one of them opens an organisation with each of these files, then with her own
        // THEN: only her own is accepted, and it belongs to the organisation opened
        await expectOpenerNamesHerOwnFile({ scene, executeQuery })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-029: should give the next organisation the file just sent while working in the first, and leave the first the files it uses',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: a person working in her organisation, one logo used there and one just sent
        const scene = await startTenantApp(deskOfOpenings(), {
          databaseEngine: dialect,
          people: ['ownerA', 'admin'],
        })

        // WHEN: she opens another with the first logo, then with the second
        // THEN: the first is refused, and the second moves to the organisation opened
        await expectFileFollowsHerToTheNext({ scene, executeQuery })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-030: should judge staff who open one for somebody, and refuse them a file of another organisation',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: staff, two customers of no organisation and one who has hers
        const scene = await startTenantApp(deskOfOpenings(), {
          databaseEngine: dialect,
          people: ['ownerA', 'admin'],
        })

        // WHEN: staff open one with a file of that organisation, of nobody, and with one of their own
        // THEN: the first is refused, and the others belong to the organisation opened
        await expectStaffJudgedThemselves({ scene, executeQuery })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-031: should refuse a link or a person its opener may not name as one that does not exist',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: an offer only staff read, and a plan everybody reads
        const scene = await startTenantApp(deskOfOpenings(), {
          databaseEngine: dialect,
          people: ['ownerA', 'admin'],
        })

        // WHEN: a person opens an organisation naming the offer, staff, then the plan and herself
        // THEN: the first two are refused as ids nothing has, and the last is stored
        await expectOpenerNamesWhatSheReads({ scene, executeQuery })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-032: should refuse a value its field does not take with the answer of an ordinary create',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: a table of branches holding the same fields as the record of an organisation
        const scene = await startTenantApp(deskOfOpenings(), {
          databaseEngine: dialect,
          people: ['ownerA', 'admin'],
        })

        // WHEN: a value one of these fields refuses is sent to each
        // THEN: both answer alike, and nothing is opened
        await expectOpeningHeldToFieldRules({ scene, executeQuery })
      }
    )

    test(
      'API-AUTH-TENANT-ORGANIZATIONS-033: should store a file sent inside the opening and make a slug from the title, as an ordinary create does',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp, executeQuery }) => {
        // GIVEN: the desk whose record holds a logo, a title and a slug
        const scene = await startTenantApp(deskOfOpenings(), {
          databaseEngine: dialect,
          people: ['ownerA', 'admin'],
        })

        // WHEN: one opening carries its logo, and another is refused by a rule
        // THEN: the first stores the file and the slug, and the second leaves no file
        await expectOpeningStoresAsACreate({ scene, executeQuery })
      }
    )
  })

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-002: should let a person whose address is verified open an organisation at sign-up and work in it, and refuse one whose address is not',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: the desk open to sign-up, and two people, one address verified
      const app = bookkeepingDesk({ creation: 'sign-up' })
      const scene = await startTenantApp(app, { databaseEngine: 'sqlite', people: [] })

      // WHEN: each opens an organisation
      // THEN: the first owns hers and works in it, the second is refused
      await expectVerifiedPersonOpensHers({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-003: should refuse a further organisation to a person who has one, and let an administrator open it for her',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: the desk open to sign-up, and a person who opened her organisation
      const app = bookkeepingDesk({ creation: 'sign-up' })
      const scene = await startTenantApp(app, { databaseEngine: 'sqlite', people: ['admin'] })

      // WHEN: she asks for another, then an administrator opens it naming her
      // THEN: she is refused, then owns both
      await expectFurtherOneGoesThroughStaff({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-004: should let only an administrator open an organisation when creation is left out',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: the desk saying nothing about who opens one
      const scene = await startTenantApp(bookkeepingDesk(), {
        databaseEngine: 'sqlite',
        people: ['none', 'admin'],
      })

      // WHEN: a signed-in person asks for one, then an administrator opens it for her
      // THEN: she is refused, then owns it
      await expectOnlyStaffOpenOne({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-005: should let a signed-in person open a second organisation and work in it when members may',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: the desk whose members may open one, and the owner of the first
      const app = bookkeepingDesk({ creation: 'members' })
      const scene = await startTenantApp(app, { databaseEngine: 'sqlite', people: ['ownerA'] })

      // WHEN: she opens a second
      // THEN: she works in it, and files there
      await expectMembersOpenAnother({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-007: should let the owner update the record describing her organisation, and nobody create, import or delete one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an organisation opened with its record, and an administrator
      const app = bookkeepingDesk({ creation: 'sign-up' })
      const scene = await startTenantApp(app, { databaseEngine: 'sqlite', people: ['admin'] })

      // WHEN: its owner corrects it, then she and staff create, import and delete one
      // THEN: the correction is kept, and the rest answers 404
      await expectRecordLivesWithIt({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-008: should list the organisations she belongs to with her role in each and the one she works in, and none of the others',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a person of two organisations out of three, and an administrator of none
      const scene = await startTenantApp(bookkeepingDesk(), {
        databaseEngine: 'sqlite',
        people: ['both', 'admin'],
      })

      // WHEN: each reads her list
      // THEN: the first reads her two, the second none
      await expectListHoldsHersOnly({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-011: should open a table, a field, a page, a component, an endpoint and a bucket to the role inside the organisation it names',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: one of each opened to organization:owner, and one to organization:member
      const scene = await startTenantApp(bookkeepingDesk(), {
        databaseEngine: 'sqlite',
        people: ['ownerA', 'memberA'],
      })

      // WHEN: the owner and a member of the same organisation use them
      // THEN: the first kind answers the owner alone, the second both
      await expectOrganisationRolesOpenEachPlace({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-012: should refuse the owner of one organisation, in another she is a member of, what only its owner may do',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a person who owns the second organisation and is a member of the first
      const app = bookkeepingDesk()
      const scene = await startTenantApp(app, { databaseEngine: 'sqlite', people: [] })

      // WHEN: he files a contract and opens the billing page in each
      // THEN: he may where he is the owner, and gets 404 where he is not
      await expectRoleReadWhereSheWorks({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-013: should let the owner rename her organisation, and answer 404 to a member of it and to the owner of another',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an organisation with an owner and a member, and the owner of another
      const app = bookkeepingDesk()
      const scene = await startTenantApp(app, { databaseEngine: 'sqlite', people: ['ownerB'] })

      // WHEN: each renames it
      // THEN: the owner's name is kept, the others get 404
      await expectOnlyItsOwnerRenames({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-014: should list every organisation to an administrator, by name and a page at a time, and answer 404 to anyone else',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: four organisations, one of them opened with its record
      const scene = await startTenantApp(bookkeepingDesk(), {
        databaseEngine: 'sqlite',
        people: ['ownerA', 'memberA', 'admin'],
      })

      // WHEN: an administrator lists them, then an owner, a member and a visitor
      // THEN: she reads who owns each and which record describes it, they get 404
      await expectStaffListThemAll({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-015: should count no administrator among the people of an organisation she did not join, and open no administration route to its owner',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: the owner of an organisation, and an administrator belonging to none
      const scene = await startTenantApp(bookkeepingDesk(), {
        databaseEngine: 'sqlite',
        people: ['ownerA', 'memberA', 'admin'],
      })

      // WHEN: the people are listed, and the owner calls the administration routes
      // THEN: the administrator is not listed, and the owner gets 404
      await expectTheTwoRolesNeverMix({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-016: should answer 404 on every route the organisation plugin adds, and change nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: the owner of an organisation, and every route the installed plugin declares
      const scene = await startTenantApp(bookkeepingDesk(), {
        databaseEngine: 'sqlite',
        people: ['ownerA', 'memberA', 'none'],
      })

      // WHEN: she calls each of them
      // THEN: 404 each time, the stored rows as before, and her own list answers
      await expectPluginRoutesClosed({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-017: should keep the organisation she chose after signing out and in, and fall back to her first one once she no longer belongs to it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a person of two organisations working in the first
      const app = bookkeepingDesk()
      const scene = await startTenantApp(app, { databaseEngine: 'sqlite', people: ['ownerB'] })

      // WHEN: she chooses the second, signs in again, is removed from it, signs in again
      // THEN: she works in the second, then in the first
      await expectChoiceKeptAcrossSessions({ scene, executeQuery })
    }
  )

  test(
    "API-AUTH-TENANT-ORGANIZATIONS-018: should refuse one organisation more than the operator's number per person with 409",
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: the desk whose members may open one, started with two per person
      const scene = await startTenantApp(bookkeepingDesk({ creation: 'members' }), {
        databaseEngine: 'sqlite',
        people: [],
        env: TWO_PER_PERSON,
      })

      // WHEN: a person opens three
      // THEN: two are opened, the third answers 409 and does not exist
      await expectNumberPerPersonHeld({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-020: should refuse an auth.organizations that cannot work when validating, and say how to fix it',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: the desk, and four versions of it with one mistake each
      // WHEN: each is validated
      // THEN: the desk is accepted, and each mistake is refused with the way out
      await expectBlockCheckedByValidate()
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-021: should refuse a role no organisation has, and either role in an app without organisations, when validating',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: an app opening its invoices to a role inside the organisation
      // WHEN: it is validated with another role, and without the block
      // THEN: each is refused, naming the table and the entry
      await expectOrganisationRolesCheckedByValidate()
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-034: should accept the app and warn when the table describing the organisations requires a field, without a default, that the person who opens one may not write',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: the desk, its customers with a status only staff may write
      // WHEN: it is validated with that status required, then with a default, optional, or opened by staff
      // THEN: the first alone is warned about, and all are accepted
      await expectFieldNobodyMaySetWarned()
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-024: should refuse a form sent from a page drawn before she switched, keep what she typed and say where she works now',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a person of both, on a page of the first with an invoice to file
      const scene = await startTenantApp(deskWithPages(), {
        databaseEngine: 'sqlite',
        people: ['both'],
      })

      // WHEN: she chooses the second in another tab, then sends the form of the first page
      // THEN: it is refused with 409, filed in neither, and still typed on a page naming the second
      await expectStalePageFilesNothing({ scene, executeQuery }, page)
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-025: should show the records of the organisation chosen in another tab on the next page she opens, one already read included',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery, page }) => {
      // GIVEN: a person of both, who has read two pages in the first
      const scene = await startTenantApp(deskWithPages(), {
        databaseEngine: 'sqlite',
        people: ['both', 'ownerA', 'ownerB'],
      })

      // WHEN: she chooses the second in another tab, then follows the links between them
      // THEN: each shows the second's records and none of the first's
      await expectNextPageOfTheChosen({ scene, executeQuery }, page)
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-026: should answer 404 to a key that lists the organisations of its holder or opens one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a desk whose members may open an organisation, and two keys of a person of both
      const scene = await startTenantApp(deskWithKeys(), {
        databaseEngine: 'sqlite',
        people: ['both'],
      })

      // WHEN: each key lists her organisations and opens one, then she does
      // THEN: the keys get 404 and open nothing, and she does both
      await expectKeysKeepToTheirOrganisation({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-035: should answer 404 to a key that renames the organisation of its owner',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: an owner with an unlimited key and a read-only one of her organisation
      const scene = await startTenantApp(deskWithKeys(), { databaseEngine: 'sqlite', people: [] })

      // WHEN: each key renames it, then she does
      // THEN: the keys get 404 and the name stays, and hers is taken
      await expectNoKeyRenames({ scene, executeQuery })
    }
  )

  test(
    'API-AUTH-TENANT-ORGANIZATIONS-027: should refuse a form sent without scripts from a page drawn before the person chose another organisation',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery, page, browser }) => {
      // GIVEN: a page filing invoices, open on the first in a browser that runs no script
      const scene = await startTenantApp(deskWithPages(), {
        databaseEngine: 'sqlite',
        people: ['both'],
      })

      // WHEN: she chooses the second in another tab, then sends the form of the first page
      // THEN: it is filed in neither, and comes back with what she typed, naming the second
      await expectUnscriptedPageFilesNothing({ scene, executeQuery }, page, browser)
    }
  )

  eachDialect('Regression', (dialect) => {
    test(
      'API-AUTH-TENANT-ORGANIZATIONS-REGRESSION: people open their organisations, each reads its own, one of both switches, and staff list them all',
      { tag: ['@regression', '@domain:auth'] },
      async ({
        startServerWithSchema,
        startTenantApp,
        executeQuery,
        request,
        createAuthenticatedAdmin,
        signUp,
        signIn,
        mailpit,
        page,
        browser,
      }) => {
        test.slow()
        const boots = { startServerWithSchema, executeQuery, request, dialect }

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-020: a block that cannot work is refused', async () => {
          await expectBlockCheckedByValidate()
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-021: a role no organisation has is refused', async () => {
          await expectOrganisationRolesCheckedByValidate()
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-034: a required field, without a default, that the person who opens one may not write', async () => {
          await expectFieldNobodyMaySetWarned()
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-001: nothing answers without the block', async () => {
          await expectNothingWithoutTheBlock({ ...boots, createAuthenticatedAdmin })
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-019: existing records are assigned first', async () => {
          await expectExistingRecordsAssignedFirst({
            ...boots,
            signUp,
            signIn,
            address: (label) => mailpit.email(label),
          })
        })

        const open = await test.step('Setup: the desk open to sign-up', async () => ({
          scene: await startTenantApp(bookkeepingDesk({ creation: 'sign-up' }), {
            databaseEngine: dialect,
            freshDatabase: true,
            // Thirteen steps sign up more people than one address may in a minute.
            env: { RATE_LIMIT_WINDOW_SECONDS: '1' },
          }),
          executeQuery,
        }))

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-016: the plugin routes are closed', async () => {
          await expectPluginRoutesClosed(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-008: her list holds hers only', async () => {
          await expectListHoldsHersOnly(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-010: none reads nothing but what is shared', async () => {
          await expectNothingWithoutAnOrganisation(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-011: the role opens each place', async () => {
          await expectOrganisationRolesOpenEachPlace(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-015: the two roles never mix', async () => {
          await expectTheTwoRolesNeverMix(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-002: a verified person opens hers', async () => {
          await expectVerifiedPersonOpensHers(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-003: a further one goes through staff', async () => {
          await expectFurtherOneGoesThroughStaff(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-006: its record is born with it', async () => {
          await expectRecordBornWithIt(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-007: its record lives with it', async () => {
          await expectRecordLivesWithIt(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-009: switching changes what she reads', async () => {
          await expectSwitchingChangesWhatSheReads(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-012: a role is read where she works', async () => {
          await expectRoleReadWhereSheWorks(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-013: only its owner renames it', async () => {
          await expectOnlyItsOwnerRenames(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-014: staff list them all', async () => {
          await expectStaffListThemAll(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-017: her choice outlives her session', async () => {
          await expectChoiceKeptAcrossSessions(open)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-004: only staff open one by default', async () => {
          const scene = await startTenantApp(bookkeepingDesk(), {
            databaseEngine: dialect,
            freshDatabase: true,
            people: ['none', 'admin'],
          })
          await expectOnlyStaffOpenOne({ scene, executeQuery })
        })

        const members =
          await test.step('Setup: the desk opened by members, two per person', async () => ({
            scene: await startTenantApp(bookkeepingDesk({ creation: 'members' }), {
              databaseEngine: dialect,
              freshDatabase: true,
              people: ['ownerA', 'admin'],
              env: TWO_PER_PERSON,
            }),
            executeQuery,
          }))

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-005: members open another', async () => {
          await expectMembersOpenAnother(members)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-018: the number per person is held', async () => {
          await expectNumberPerPersonHeld(members)
        })

        await test.step('Setup: the same members, a full record for each company', async () => {
          await members.scene.restart({ app: deskOfOpenings() })
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-028: she opens an organisation with a file she uploaded', async () => {
          await expectOpenerNamesHerOwnFile(members)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-029: the file she has just sent goes to the next', async () => {
          await expectFileFollowsHerToTheNext(members)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-030: staff are judged themselves', async () => {
          await expectStaffJudgedThemselves(members)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-031: a link or a person she may name', async () => {
          await expectOpenerNamesWhatSheReads(members)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-032: every other value keeps the rules of its field', async () => {
          await expectOpeningHeldToFieldRules(members)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-033: a file inside, and a slug from the title', async () => {
          await expectOpeningStoresAsACreate(members)
        })

        // Two boots of one app: the first story ends with an organisation erased.
        await test.step('API-AUTH-TENANT-ORGANIZATIONS-022: roles go with the records assigned', async () => {
          const scene = await startTenantApp(auditDesk(), {
            databaseEngine: dialect,
            freshDatabase: true,
            people: ['ownerA', 'memberA', 'ownerB', 'both'],
          })
          await expectGrantsAssignedWithTheirRecords({ scene, executeQuery })
        })

        // Re-boot: the organisation erased above holds the records of this one.
        await test.step('API-AUTH-TENANT-ORGANIZATIONS-023: a role counts where its records are', async () => {
          const scene = await startTenantApp(auditDesk(), {
            databaseEngine: dialect,
            freshDatabase: true,
            people: ['both', 'memberB'],
          })
          await expectUnfiledGrantCountsWhereItsRecordsAre({ scene, executeQuery })
        })

        const drawn = await test.step('Setup: the desk with its pages', async () => ({
          scene: await startTenantApp(deskWithPages(), {
            databaseEngine: dialect,
            freshDatabase: true,
            people: ['both', 'ownerA', 'ownerB'],
          }),
          executeQuery,
        }))

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-025: the next page is of the one she chose', async () => {
          await expectNextPageOfTheChosen(drawn, page)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-024: a page drawn before the switch files nothing', async () => {
          await expectStalePageFilesNothing(drawn, page)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-027: nor does one whose scripts never ran', async () => {
          await expectUnscriptedPageFilesNothing(drawn, page, browser)
        })

        const keyed = await test.step('Setup: the desk opened by keys too', async () => ({
          scene: await startTenantApp(deskWithKeys(), {
            databaseEngine: dialect,
            freshDatabase: true,
            people: ['both'],
          }),
          executeQuery,
        }))

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-026: a key keeps to its organisation', async () => {
          await expectKeysKeepToTheirOrganisation(keyed)
        })

        await test.step('API-AUTH-TENANT-ORGANIZATIONS-035: a key renames nothing', async () => {
          await expectNoKeyRenames(keyed)
        })
      }
    )
  })
})
