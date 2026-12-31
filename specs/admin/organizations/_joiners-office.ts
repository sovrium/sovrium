/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@/specs/fixtures'
import { passkeyPages } from '@/specs/fixtures/passkeys'
import { sqlFor } from '@/specs/helpers/account-erasure'
import { readJson } from '@/specs/helpers/two-organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type {
  PersonName,
  ScenePerson,
  TenantAppOptions,
  TenantScene,
} from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * The app the staff specs of customer organisations share, and what staff read
 * of one. Used by `specs/admin/organizations/customer-organizations.spec.ts`,
 * `specs/admin/console/dashboard/customer-organizations.spec.ts` and
 * `specs/admin/console/dashboard/records-organization.spec.ts`.
 */

const OWNER = 'organization:owner'
const MEMBER = 'organization:member'

const TEAM = {
  read: ['admin', MEMBER],
  create: [MEMBER],
  update: [MEMBER],
  delete: [MEMBER],
} as const

const LINK_TO_JOB = {
  type: 'relationship',
  relatedTable: 'jobs',
  relationType: 'many-to-one',
  displayField: 'title',
} as const

/**
 * An office doing the paperwork of joiners. Each customer has a record in
 * `customers`, its jobs, the quotes that must name one, and its invoices, kept
 * ten years; the price list is common to all. Staff open the customers.
 */
export const joinersOffice = (change: Partial<AppEncoded> = {}): AppEncoded => ({
  name: 'joiners-office',
  auth: {
    strategies: [{ type: 'emailAndPassword' }, { type: 'anonymous', role: 'guest' }],
    roles: [{ name: 'guest', description: 'Looks at the price list before signing up', level: 5 }],
    defaultRole: 'member',
    allowSignUp: true,
    apiKeys: true,
    organizations: { creation: 'staff', table: 'customers', sharedTables: ['price_list'] },
  },
  buckets: [
    {
      name: 'documents',
      permissions: { upload: [MEMBER], download: ['admin', MEMBER] },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'legal_name', type: 'single-line-text', required: true },
        { id: 2, name: 'town', type: 'single-line-text' },
      ],
      // A company is one customer of the office.
      unique: [{ fields: ['legal_name'], across: 'all-organizations' }],
      permissions: { read: ['admin', MEMBER], update: ['admin', OWNER] },
    },
    {
      id: 2,
      name: 'jobs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'stage', type: 'single-line-text' },
        { id: 3, name: 'plan', type: 'single-attachment', bucket: 'documents' },
      ],
      permissions: TEAM,
    },
    {
      id: 3,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text', required: true },
        { id: 2, name: 'job', ...LINK_TO_JOB, required: true },
      ],
      permissions: TEAM,
    },
    {
      id: 4,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        { id: 2, name: 'issued_on', type: 'date' },
      ],
      legalKeep: { years: 10, field: 'issued_on' },
      permissions: TEAM,
    },
    {
      id: 5,
      name: 'price_list',
      fields: [{ id: 1, name: 'label', type: 'single-line-text', required: true }],
      permissions: { read: 'all', create: ['admin'], update: ['admin'] },
    },
  ],
  ...change,
})

/** The same office asking its administrators for a passkey, with the pages that take one. */
export const officeAskingForPasskeys = (): AppEncoded => {
  const office = joinersOffice()
  return {
    ...office,
    auth: { ...office.auth!, passkeys: { requireForAdmin: true } },
    pages: [
      ...passkeyPages,
      {
        name: 'welcome',
        path: '/welcome',
        meta: { lang: 'en-US', title: 'Welcome', description: 'Where a sign-in lands' },
        components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
      },
    ],
  }
}

/** The same office for one company only: no organisation is declared. */
export const officeOfOneCompany = (): AppEncoded => {
  const { buckets: _buckets, tables = [], ...office } = joinersOffice()
  return {
    ...office,
    auth: { strategies: [{ type: 'emailAndPassword' }], allowSignUp: true },
    tables: tables
      .filter(({ name }) => name === 'jobs')
      .map((table) => ({
        ...table,
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'stage', type: 'single-line-text' },
        ],
        permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
      })),
  }
}

// ─── What staff read ────────────────────────────────────────────────────────

/** `GET /api/admin/organizations/{id}`. */
export interface StaffOrganization {
  readonly id: string
  readonly name: string | null
  readonly status: 'open' | 'closed' | 'erased'
  readonly memberCount: number
  readonly owners: readonly string[]
  readonly createdAt: string
  readonly closedAt: string | null
  readonly record: { readonly table: string; readonly id: string; readonly title: string } | null
}

/** The address of one organisation, or of an act on it, for staff. */
export const staffPath = (
  { id }: Pick<SceneOrganization, 'id'>,
  act?: 'members' | 'close' | 'erase'
): string => `/api/admin/organizations/${id}${act === undefined ? '' : `/${act}`}`

/** One organisation as its own staff read answers it. */
export const readAsStaff = async (
  request: APIRequestContext,
  organization: Pick<SceneOrganization, 'id'>
): Promise<StaffOrganization> =>
  (await readJson<{ readonly organization: StaffOrganization }>(request, staffPath(organization)))
    .organization

/** Where an organisation stands in the database, whatever the route under test answers. */
export const standingOf = async (
  scene: TenantScene,
  { id }: Pick<SceneOrganization, 'id'>
): Promise<string | undefined> => {
  const closed = await scene.rows(await scene.closingTable(), { organization_id: id })
  if (closed.length === 0) return 'open'
  return closed[0]?.['erased_at'] === null ? 'closed' : 'erased'
}

interface AuditLine {
  readonly action: string
  readonly actor: { readonly type: string; readonly id: string | null; readonly email?: string }
  readonly resource: { readonly type: string; readonly id: string }
}

/** The lines the audit log has about one act on an organisation. */
export const auditLinesOf = async (
  request: APIRequestContext,
  { id }: Pick<SceneOrganization, 'id'>,
  action: 'organization.created' | 'organization.closed' | 'organization.erased'
): Promise<readonly AuditLine[]> =>
  (
    await readJson<{ readonly items: readonly AuditLine[] }>(
      request,
      `/api/admin/audit-log?resourceType=organization&q=${id}`
    )
  ).items.filter((line) => line.action === action)

// ─── Setting the scene ──────────────────────────────────────────────────────

/** Open a customer as staff do, with the record that describes it. */
export const openCustomer = (
  scene: TenantScene,
  { name, legalName, owner }: { name: string; legalName: string; owner: ScenePerson }
): Promise<SceneOrganization> =>
  scene.underTest.openOrganization(scene.people.admin, {
    name,
    owner: owner.email,
    record: { legal_name: legalName, town: 'Brindle' },
  })

type StartTenantApp = (app: AppEncoded, options: TenantAppOptions) => Promise<TenantScene>

/** The office keeping its files in a folder, and an empty one it can be pointed at. */
export const officeOnAFolder = async (
  startTenantApp: StartTenantApp,
  dialect: DatabaseDialect | undefined,
  {
    people = ['ownerA', 'memberA', 'admin'],
    env: more = {},
  }: Pick<TenantAppOptions, 'people' | 'env'> = {}
) => {
  const [folder, empty] = await Promise.all(
    [1, 2].map(() => mkdtemp(join(tmpdir(), 'sovrium-joiners-files-')))
  )
  const env = (directory: string) => ({
    ...more,
    STORAGE_PROVIDER: 'local',
    STORAGE_LOCAL_DIRECTORY: directory,
  })
  const scene = await startTenantApp(joinersOffice(), {
    ...(dialect === undefined ? {} : { databaseEngine: dialect }),
    people,
    useStorage: false,
    env: env(folder!),
  })
  return {
    scene,
    folder: folder!,
    keepFilesIn: (directory: 'the folder' | 'an empty one') =>
      scene.restart({ env: env(directory === 'the folder' ? folder! : empty!) }),
    clean: () =>
      Promise.all([folder!, empty!].map((path) => rm(path, { recursive: true, force: true }))),
  }
}

export type OfficeOnAFolder = Awaited<ReturnType<typeof officeOnAFolder>>

/** Where the people of a recast scene belong, and in which organisation they start working. */
const PLACES: Readonly<Partial<Record<PersonName, { key: 'a' | 'b'; role: 'owner' | 'member' }>>> =
  {
    ownerA: { key: 'a', role: 'owner' },
    memberA: { key: 'a', role: 'member' },
    ownerB: { key: 'b', role: 'owner' },
    memberB: { key: 'b', role: 'member' },
    adminOwner: { key: 'b', role: 'owner' },
  }

/**
 * The same scene with two more organisations and people of their own, so each
 * step of a regression closes and erases what it alone filled. The staff stay.
 */
export const recast = async (
  scene: TenantScene,
  subject: string,
  names: readonly PersonName[]
): Promise<TenantScene> => {
  const people: Partial<Record<PersonName, ScenePerson>> = { admin: scene.people.admin }
  for (const name of names) {
    people[name] =
      name === 'adminOwner' ? scene.people.adminOwner : await scene.addPerson(`${name}-${subject}`)
  }
  const open = async (key: 'a' | 'b', name: string) => {
    const hers = names.flatMap((each) => {
      const place = PLACES[each]
      return place?.key === key ? [[people[each]!, place.role] as const] : []
    })
    const organization = await scene.createOrganization(name, hers)
    for (const [person] of hers) await scene.workIn(person, organization)
    return organization
  }
  const organizations = {
    a: await open('a', `First ${subject}`),
    b: await open('b', `Second ${subject}`),
  }
  return Object.create(scene, {
    organizations: { value: organizations },
    people: { value: people },
  }) as TenantScene
}

/** Put a drawing on a job, as a person of its organisation; answers the key of the file. */
export const attachPlan = async (
  { request }: ScenePerson,
  job: string | number,
  text: string
): Promise<string> => {
  const uploaded = await request.post('/api/buckets/documents/files', {
    multipart: { file: { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from(text) } },
  })
  expect(uploaded.status(), await uploaded.text()).toBeLessThan(300)
  const { key } = (await uploaded.json()) as { readonly key: string }
  const kept = await request.patch(`/api/tables/jobs/records/${job}`, {
    data: { fields: { plan: key } },
  })
  expect(kept.status(), await kept.text()).toBe(200)
  return key
}

/**
 * How long a passkey answers for an act that ends a customer. The number is not settled
 * (DEC-2065, point 23): it is written here and nowhere else.
 */
export const CONFIRMATION_MINUTES = 5

/** Make every session of a person one she opened this many minutes ago. */
export const openedMinutesAgo = async (
  { dialect }: TenantScene,
  executeQuery: ExecuteQueryFn,
  { userId }: ScenePerson,
  minutes: number
): Promise<void> => {
  const then =
    dialect === 'sqlite'
      ? String(Date.now() - minutes * 60_000)
      : `now() - INTERVAL '${minutes} minutes'`
  const { rowCount } = await executeQuery(
    `UPDATE ${sqlFor(dialect).auth('session')} SET created_at = ${then} WHERE user_id = '${userId}'`
  )
  expect(rowCount, 'she is signed in').toBeGreaterThan(0)
}

/** Say when an organisation was opened, and closed: days a page can be read against. */
export const datedAt = async (
  scene: TenantScene,
  executeQuery: ExecuteQueryFn,
  organization: SceneOrganization,
  { opened, closed }: { readonly opened: string; readonly closed?: string }
): Promise<void> => {
  const { dialect } = scene
  const then = dialect === 'sqlite' ? String(Date.parse(opened)) : `'${opened}'`
  const { rowCount } = await executeQuery(
    `UPDATE ${sqlFor(dialect).auth('organization')} SET created_at = ${then} WHERE id = '${organization.id}'`
  )
  expect(rowCount, `${organization.name} exists`).toBe(1)
  if (closed === undefined) return
  await scene.moveClosingDateBack(organization, (Date.now() - Date.parse(closed)) / 86_400_000)
}

/** Give an organisation many people at once, past any page: accounts, then their places. */
export const seatMany = async (
  { dialect }: TenantScene,
  executeQuery: ExecuteQueryFn,
  { id }: SceneOrganization,
  count: number
): Promise<void> => {
  const { auth, now } = sqlFor(dialect)
  // SQLite gives an account no date of its own, so both are written.
  const accounts = Array.from({ length: count }, (_, index) => {
    const n = String(index).padStart(String(count - 1).length, '0')
    return `('crew-id-${n}', 'crew User ${n}', 'crew-${n}@example.com', 'member', ${now}, ${now})`
  })
  await executeQuery(
    `INSERT INTO ${auth('user')} (id, name, email, role, created_at, updated_at) VALUES ${accounts.join(', ')}`
  )
  await executeQuery(
    `INSERT INTO ${auth('member')} (id, organization_id, user_id, role, created_at)
     SELECT 'seat-' || id, '${id}', id, 'member', ${now} FROM ${auth('user')} WHERE email LIKE 'crew-%'`
  )
}
