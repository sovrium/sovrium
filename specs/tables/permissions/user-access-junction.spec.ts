/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { userAccessListResponseSchema, userAccessRecordSchema } from '@/domain/models/api/tables'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { userAccessInsert } from '@/specs/fixtures/user-access-seed'
import { expectRefusedNaming } from '@/specs/helpers/unknown-name'
import type { ServerFixtures, SignUpData } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for `user_access` Junction
 *
 * Source: docs/user-stories/as-developer/tables/permissions/user-access-junction.md
 * User Story: US-TABLES-PERMISSIONS-USER-ACCESS-JUNCTION
 *
 * Engine-level multi-tenant junction with generic shape:
 *   (user_id, table_slug, record_ids[], role) + audit columns.
 *
 * Validates against `auth.scopeTables` and `auth.roles` at insert time.
 */

const scopedAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [{ name: 'customer-admin' }, { name: 'customer-member' }, { name: 'engineer' }],
  scopeTables: ['clients', 'projects'],
}

const ADMIN_EMAIL = 'useraccess-regression-admin@example.com'
const ADMIN_PASSWORD = 'GranterPass123!'

/**
 * A client portal whose `projects` table is listed in `auth.scopeTables`. The
 * engine therefore keys it with a generated TEXT id (random hex) instead of an integer. No
 * `permissions` and no row rule: an admin may do anything, so any 404 below is about the id, never
 * about access.
 */
const scopedProjectsApp = {
  name: 'client-portal',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'client' }, { name: 'reviewer' }],
    scopeTables: ['projects'],
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'stage', type: 'single-line-text' as const },
      ],
    },
  ],
}

/**
 * The shape of a generated TEXT key: a random hex string — 32 characters on
 * SQLite, a hyphenated UUID spelling on PostgreSQL. Never a plain integer.
 */
const GENERATED_TEXT_ID = /^(?=.*[a-f-])[0-9a-f-]{32,36}$/

/** Create one project through the records API and return its generated id. */
const createProject = async (
  request: APIRequestContext,
  fields: Readonly<Record<string, string>>
): Promise<string> => {
  const created = await request.post('/api/tables/projects/records', { data: { fields } })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { id: string }
  // The scenario only means something on a TEXT key — an integer here would
  // make every assertion below pass for the wrong reason.
  expect(id).toMatch(GENERATED_TEXT_ID)
  return id
}

/**
 * The same portal, with access decided by grants: an account reads a project
 * only when one of its grants names it. `client` is a grant role, so an account
 * holding no grant holds no role that may read the table at all.
 */
const grantedPortalApp = {
  ...scopedProjectsApp,
  tables: [
    {
      ...scopedProjectsApp.tables[0]!,
      permissions: {
        read: ['admin', 'client', 'reviewer'],
        create: ['admin'],
        update: ['admin'],
      },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'id',
            operator: 'in' as const,
            value: '$currentUser.assignments.projects',
          },
        },
      },
    },
  ],
}

const PORTAL_ADMIN = {
  email: 'margot.ops@harbourworks.example',
  password: 'MargotOps123!',
  name: 'Margot Lefèvre',
}
const CLIENT_NADIA = {
  email: 'nadia.client@quaysidegroup.example',
  password: 'NadiaClient123!',
  name: 'Nadia Benali',
}
const CLIENT_TOMAS = {
  email: 'tomas.client@quaysidegroup.example',
  password: 'TomasClient123!',
  name: 'Tomás Ferreira',
}

const CLIENT_ANA = {
  email: 'ana.client@quaysidegroup.example',
  password: 'AnaClient123!',
  name: 'Ana Costa',
}

/**
 * Sign up the account a grant is minted for, and return its id — a grant names
 * a real account (APP-TABLES-USERACCESS-026). Signing up takes the session
 * over, so call it BEFORE the admin signs in.
 */
const signUpGrantee = async (signUp: ServerFixtures['signUp'], name: string): Promise<string> => {
  const local = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replaceAll(' ', '.')
  const { user } = await signUp({
    email: `${local}@acme-clients.example`,
    password: 'GranteePass123!',
    name,
  })
  return user.id
}

/** Mint one grant as the signed-in admin and return its id. */
const mintGrant = async (
  request: APIRequestContext,
  fields: {
    readonly user_id: string
    readonly table_slug: string
    readonly record_ids: readonly string[]
    readonly role: string
  }
): Promise<string> => {
  const minted = await request.post('/api/tables/user_access/records', { data: { fields } })
  expect(minted.status()).toBe(201)
  return ((await minted.json()) as { id: string }).id
}

/** The project names the signed-in account can list — `undefined` when the table answers 404. */
const projectNamesListed = async (
  request: APIRequestContext
): Promise<readonly string[] | undefined> => {
  const listed = await request.get('/api/tables/projects/records')
  if (listed.status() === 404) return undefined
  expect(listed.status()).toBe(200)
  const { records } = (await listed.json()) as {
    records: ReadonlyArray<{ fields: { name?: string } }>
  }
  return records.map((record) => String(record.fields.name)).toSorted()
}

/**
 * A portal whose published projects every member reads, and whose clients also
 * change the projects they are assigned (`-034`). The row rule has two branches,
 * "assigned to her" or "published"; writing is granted to `client` and not to
 * `member`, the account role everyone signs up with, nor to `reviewer`.
 */
const publishedProjectsApp = {
  ...scopedProjectsApp,
  tables: [
    {
      ...scopedProjectsApp.tables[0]!,
      fields: [
        ...scopedProjectsApp.tables[0]!.fields,
        { id: 3, name: 'note', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'client', 'reviewer'],
        create: ['admin', 'client'],
        update: ['admin', 'client'],
        delete: ['admin', 'client'],
      },
      rowLevelPermissions: {
        read: {
          when: {
            logic: 'or' as const,
            conditions: [
              {
                field: 'id',
                operator: 'in' as const,
                value: '$currentUser.assignments.projects',
              },
              { field: 'stage', operator: 'eq' as const, value: 'Published' },
            ],
          },
        },
      },
    },
  ],
}

/**
 * Every way the records API changes or deletes the project `id`, as the
 * signed-in account, one after the other. Each answer is the status code. The
 * batch delete names `batchId`, so that no road finds its record gone.
 */
const writeEveryWayOn = async (
  request: APIRequestContext,
  {
    id,
    name,
    batchId = id,
  }: { readonly id: string; readonly name: string; readonly batchId?: string }
): Promise<Readonly<Record<string, number>>> => {
  const base = '/api/tables/projects/records'
  const fields = { note: 'Seen on site' }
  const update = await request.patch(`${base}/${id}`, { data: { fields } })
  const editForm = await request.post(`${base}/${id}/update`, { form: fields, maxRedirects: 0 })
  const batchUpdate = await request.patch(`${base}/batch`, { data: { records: [{ id, fields }] } })
  const bulkUpdate = await request.post(`${base}/bulk-update`, {
    form: { _ids: JSON.stringify([id]), _data: JSON.stringify(fields) },
  })
  const upsert = await request.post(`${base}/upsert`, {
    data: { records: [{ fields: { name, ...fields } }], fieldsToMergeOn: ['name'] },
  })
  const batchDelete = await request.delete(`${base}/batch`, { data: { ids: [batchId] } })
  const remove = await request.delete(`${base}/${id}`)
  return {
    update: update.status(),
    editForm: editForm.status(),
    batchUpdate: batchUpdate.status(),
    bulkUpdate: bulkUpdate.status(),
    upsert: upsert.status(),
    batchDelete: batchDelete.status(),
    delete: remove.status(),
  }
}

/** Both ways the records API takes the project `id` out of the trash, as status codes. */
const restoreEveryWay = async (
  request: APIRequestContext,
  id: string
): Promise<Readonly<Record<string, number>>> => {
  const base = '/api/tables/projects/records'
  const batchRestore = await request.post(`${base}/batch/restore`, { data: { ids: [id] } })
  const restore = await request.post(`${base}/${id}/restore`)
  return { batchRestore: batchRestore.status(), restore: restore.status() }
}

/** What a project is stored with, and whether it is in the trash, read beneath every door. */
const projectStored = async (
  executeQuery: ServerFixtures['executeQuery'],
  id: string
): Promise<{ readonly note: unknown; readonly deleted: boolean }> => {
  const { rows } = await executeQuery(`SELECT note, deleted_at FROM projects WHERE id = '${id}'`)
  return { note: rows[0]?.note ?? null, deleted: (rows[0]?.deleted_at ?? null) !== null }
}

/**
 * APP-TABLES-USERACCESS-034: a role held on one record decides what she may do
 * to that record; on every other one her account's own role decides.
 */
const expectGrantRoleRulesItsRecordOnly = async (
  fixtures: Pick<
    ServerFixtures,
    'request' | 'executeQuery' | 'createAuthenticatedAdmin' | 'signUp' | 'signIn'
  >
): Promise<void> => {
  const { request, executeQuery, createAuthenticatedAdmin, signUp, signIn } = fixtures
  // GIVEN: a project assigned to Nadia as a client, one assigned to her as a
  // reviewer, two published to everyone and one more in the trash, and Tomás, a
  // member with no assignment
  await createAuthenticatedAdmin(PORTAL_ADMIN)
  const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
  const ramp = await createProject(request, { name: 'Old ferry ramp', stage: 'Survey' })
  const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Published' })
  const resurfacing = await createProject(request, {
    name: 'Dock 4 resurfacing',
    stage: 'Published',
  })
  const slipway = await createProject(request, { name: 'Slipway survey', stage: 'Published' })
  expect((await request.delete(`/api/tables/projects/records/${slipway}`)).status()).toBe(204)
  const { user: nadia } = await signUp(CLIENT_NADIA)
  await signUp(CLIENT_TOMAS)
  await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
  const assignment = { user_id: nadia.id, table_slug: 'projects' }
  await mintGrant(request, { ...assignment, record_ids: [refit], role: 'client' })
  await mintGrant(request, { ...assignment, record_ids: [ramp], role: 'reviewer' })

  const publishedPair = { id: lighting, name: 'Quayside lighting', batchId: resurfacing }

  // AND (reference): Tomás reads a published project and may change none, by
  // any road
  await signIn({ email: CLIENT_TOMAS.email, password: CLIENT_TOMAS.password })
  expect((await request.get(`/api/tables/projects/records/${lighting}`)).status()).toBe(200)
  const ownRoleAnswers = await writeEveryWayOn(request, publishedPair)
  expect(new Set(Object.values(ownRoleAnswers))).toEqual(new Set([404]))
  expect(await restoreEveryWay(request, slipway)).toEqual({ batchRestore: 404, restore: 404 })

  // WHEN: Nadia changes the project she is assigned as a client
  await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
  const assigned = await request.patch(`/api/tables/projects/records/${refit}`, {
    data: { fields: { note: 'Crane booked' } },
  })

  // THEN: it is changed, and she still reads all four
  expect(assigned.status()).toBe(200)
  expect(await projectStored(executeQuery, refit)).toEqual({ note: 'Crane booked', deleted: false })
  expect(await projectNamesListed(request)).toEqual([
    'Dock 4 resurfacing',
    'Harbour refit',
    'Old ferry ramp',
    'Quayside lighting',
  ])

  // WHEN: she changes, then deletes, the published projects no assignment of
  // hers names, by every road
  const published = await writeEveryWayOn(request, publishedPair)

  // THEN: she is answered as her own role is, and both are as they were
  expect(published).toEqual(ownRoleAnswers)
  expect(await projectStored(executeQuery, lighting)).toEqual({ note: null, deleted: false })
  expect(await projectStored(executeQuery, resurfacing)).toEqual({ note: null, deleted: false })

  // WHEN: she takes the published project in the trash out of it
  // THEN: she may not, one at a time or by batch, and it stays there
  expect(await restoreEveryWay(request, slipway)).toEqual({ batchRestore: 404, restore: 404 })
  expect((await projectStored(executeQuery, slipway)).deleted).toBe(true)

  // WHEN: she changes, then deletes, the project she is assigned as a reviewer
  const reviewed = await writeEveryWayOn(request, { id: ramp, name: 'Old ferry ramp' })

  // THEN: her role there reads and does not write, and the project is as it was
  expect(reviewed).toEqual(ownRoleAnswers)
  expect(await projectStored(executeQuery, ramp)).toEqual({ note: null, deleted: false })

  // WHEN: one batch names the project she is assigned and a published one
  const mixed = await request.patch('/api/tables/projects/records/batch', {
    data: {
      records: [
        { id: refit, fields: { note: 'Handed over' } },
        { id: resurfacing, fields: { note: 'Handed over' } },
      ],
    },
  })

  // THEN: the batch is refused whole and neither project moved
  expect(mixed.status()).toBe(404)
  expect(await projectStored(executeQuery, refit)).toEqual({ note: 'Crane booked', deleted: false })
  expect(await projectStored(executeQuery, resurfacing)).toEqual({ note: null, deleted: false })

  // WHEN: she deletes the project she is assigned as a client
  const removed = await request.delete(`/api/tables/projects/records/${refit}`)

  // THEN: it is deleted: her role there covers it
  expect(removed.status()).toBe(204)
  expect((await projectStored(executeQuery, refit)).deleted).toBe(true)

  // WHEN: she takes it out of the trash
  const restored = await request.post(`/api/tables/projects/records/${refit}/restore`)

  // THEN: it is back: a restore follows the same role
  expect(restored.status()).toBe(200)
  expect((await projectStored(executeQuery, refit)).deleted).toBe(false)
}

/** -033: a name the route does not know changes nothing of a grant. */
const expectUnknownNameKeepsTheGrant = async (
  request: APIRequestContext,
  { signUp, signIn }: Pick<ServerFixtures, 'signUp' | 'signIn'>,
  person: SignUpData
): Promise<void> => {
  const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
  const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
  const { user } = await signUp(person)
  await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
  const granted = { user_id: user.id, table_slug: 'projects', role: 'client' }
  const grantId = await mintGrant(request, { ...granted, record_ids: [refit, lighting] })
  const address = `/api/tables/user_access/records/${grantId}`

  // WHEN: the admin makes her a reviewer of the refit alone, the refit under
  // a name the route does not know or in a place it does not read
  for (const [name, data] of [
    ['recordIds', { fields: { role: 'reviewer', recordIds: [refit] } }],
    ['records', { fields: { role: 'reviewer', records: [refit] } }],
    ['record_ids', { fields: { role: 'reviewer' }, record_ids: [refit] }],
  ] as const) {
    // THEN: 400 naming it, and the grant is as it was
    await expectRefusedNaming(await request.patch(address, { data }), name)
    const kept = (await (await request.get(address)).json()) as { fields: object }
    expect(kept.fields).toMatchObject({ ...granted, record_ids: [refit, lighting] })
  }

  // WHEN: the change names the refit as the route does
  const changed = await request.patch(address, {
    data: { fields: { role: 'reviewer', record_ids: [refit] } },
  })

  // THEN: she is a reviewer of the refit, and reads nothing else
  expect(changed.status()).toBe(200)
  expect(await changed.json()).toMatchObject({
    fields: { ...granted, role: 'reviewer', record_ids: [refit] },
  })
  await signIn({ email: person.email, password: person.password })
  expect(await projectNamesListed(request)).toEqual(['Harbour refit'])
}

test.describe('US-TABLES-PERMISSIONS-USER-ACCESS-JUNCTION: User Access Junction', () => {
  test(
    'APP-TABLES-USERACCESS-001: row with table_slug=clients grants access to those records and ownership chains',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signUp }) => {
      // GIVEN: A user_access row scoping a customer to client 'c1'
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          {
            name: 'projects',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
            ],
          },
        ],
      } as never)

      const granteeId = await signUpGrantee(signUp, 'Clara Duval')
      await createAuthenticatedAdmin()
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        "INSERT INTO projects (id, name, client_id) VALUES ('p1', 'Acme Project', 'c1')",
      ])

      // WHEN: We grant a user customer-admin access to clients=c1
      const response = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: granteeId,
            table_slug: 'clients',
            record_ids: ['c1'],
            role: 'customer-admin',
          },
        },
      })

      // THEN: Insert succeeds; the row references c1
      expect(response.status()).toBe(201)
      const row = await response.json()
      expect(row.fields.table_slug).toBe('clients')
      expect(row.fields.record_ids).toContain('c1')
    }
  )

  test(
    'APP-TABLES-USERACCESS-002: row with table_slug=projects + multi record_ids grants only those records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signUp }) => {
      // GIVEN: Two project records exist
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [{ name: 'projects', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const granteeId = await signUpGrantee(signUp, 'Hugo Martin')
      await createAuthenticatedAdmin()
      await executeQuery([
        "INSERT INTO projects (id, name) VALUES ('p1', 'Alpha'), ('p2', 'Beta'), ('p3', 'Gamma')",
      ])

      // WHEN: A user is granted access to p1 and p2 only
      const response = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: granteeId,
            table_slug: 'projects',
            record_ids: ['p1', 'p2'],
            role: 'customer-member',
          },
        },
      })

      // THEN: Insert succeeds with exactly those two records
      expect(response.status()).toBe(201)
      const row = await response.json()
      expect(row.fields.record_ids).toEqual(['p1', 'p2'])
      expect(row.fields.record_ids).not.toContain('p3')
    }
  )

  test(
    'APP-TABLES-USERACCESS-003: rejects row with table_slug not in auth.scopeTables',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp }) => {
      // GIVEN: scopeTables only declares 'clients' and 'projects'
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const granteeId = await signUpGrantee(signUp, 'Inès Roux')
      await createAuthenticatedAdmin()

      // WHEN: We try to insert a row referencing 'orgs' (not in scopeTables)
      const response = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: granteeId,
            table_slug: 'orgs',
            record_ids: ['00000000-0000-0000-0000-000000000031'],
            role: 'customer-admin',
          },
        },
      })

      // THEN: 400 with explanatory error
      expect(response.status()).toBe(400)
      const body = await response.json()
      expect(JSON.stringify(body)).toContain('scopeTables')
    }
  )

  test(
    'APP-TABLES-USERACCESS-004: rejects row with role not in auth.roles',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signUp }) => {
      // GIVEN: auth.roles declares customer-admin / customer-member / engineer only
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const granteeId = await signUpGrantee(signUp, 'Jules Petit')
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO clients (id, name) VALUES ('c1', 'Acme')")

      // WHEN: We try to insert a row with role='superadmin' (not declared)
      const response = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: granteeId,
            table_slug: 'clients',
            record_ids: ['c1'],
            role: 'superadmin',
          },
        },
      })

      // THEN: 400 with explanatory error
      expect(response.status()).toBe(400)
      const body = await response.json()
      expect(JSON.stringify(body)).toContain('role')
    }
  )

  test(
    'APP-TABLES-USERACCESS-005: rejects row with empty record_ids array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp }) => {
      // GIVEN: A configured app
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const granteeId = await signUpGrantee(signUp, 'Léna Garnier')
      await createAuthenticatedAdmin()

      // WHEN: We try to insert with empty record_ids
      const response = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: granteeId,
            table_slug: 'clients',
            record_ids: [],
            role: 'customer-admin',
          },
        },
      })

      // THEN: 400; record_ids must be non-empty
      expect(response.status()).toBe(400)
    }
  )

  test(
    'APP-TABLES-USERACCESS-006: a single user can have multiple rows (different table_slug or different record_ids)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signUp }) => {
      // GIVEN: A configured app with both scope tables populated
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          { name: 'projects', fields: [{ name: 'name', type: 'single-line-text' }] },
        ],
      } as never)

      const userId = await signUpGrantee(signUp, 'Marc Lambert')
      await createAuthenticatedAdmin()
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO projects (id, name) VALUES ('p1', 'Alpha')",
      ])

      // WHEN: We insert three rows for the same user across different scopes
      const r1 = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: userId,
            table_slug: 'clients',
            record_ids: ['c1'],
            role: 'customer-admin',
          },
        },
      })
      const r2 = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: userId,
            table_slug: 'clients',
            record_ids: ['c2'],
            role: 'customer-member',
          },
        },
      })
      const r3 = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: userId,
            table_slug: 'projects',
            record_ids: ['p1'],
            role: 'engineer',
          },
        },
      })

      // THEN: All three inserts succeed
      expect(r1.status()).toBe(201)
      expect(r2.status()).toBe(201)
      expect(r3.status()).toBe(201)

      // AND: We can read all three back
      const list = await request.get(`/api/tables/user_access/records?user_id=${userId}`)
      const body = await list.json()
      expect(body.records).toHaveLength(3)
    }
  )

  test(
    'APP-TABLES-USERACCESS-007: user_access role is independent of Better Auth global role',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signUp }) => {
      // GIVEN: An app where Better Auth distinguishes admin/member globally
      // and user_access uses customer-* roles
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      // A plain sign-up holds Better Auth's global `member` role
      const memberId = await signUpGrantee(signUp, 'Noémie Faure')
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO clients (id, name) VALUES ('c1', 'Acme')")

      // WHEN: We grant a Better-Auth member user a customer-admin row in user_access
      const response = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: memberId,
            table_slug: 'clients',
            record_ids: ['c1'],
            role: 'customer-admin',
          },
        },
      })

      // THEN: Insert succeeds — the two role layers are independent
      expect(response.status()).toBe(201)
      const row = await response.json()
      expect(row.fields.role).toBe('customer-admin')
    }
  )

  test(
    'APP-TABLES-USERACCESS-008: created_at and created_by capture grant provenance',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signUp }) => {
      // GIVEN: An app with auth and a single client
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const granteeId = await signUpGrantee(signUp, 'Paul Mercier')
      const { user: granter } = await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO clients (id, name) VALUES ('c1', 'Acme')")

      // WHEN: We insert a grant
      const before = Date.now()
      const response = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: granteeId,
            table_slug: 'clients',
            record_ids: ['c1'],
            role: 'customer-admin',
          },
        },
      })
      const after = Date.now()

      // THEN: created_at is auto-populated and created_by is the authenticated admin
      expect(response.status()).toBe(201)
      const row = await response.json()
      const createdAt = new Date(row.fields.created_at).getTime()
      expect(createdAt).toBeGreaterThanOrEqual(before)
      expect(createdAt).toBeLessThanOrEqual(after + 1000)
      expect(row.fields.created_by).toBe(granter.id)
    }
  )

  test(
    'APP-TABLES-USERACCESS-009: a non-admin cannot mint a user_access grant — including one for itself',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: The multi-tenant junction configured exactly as the specs above
      // configure it. `user_access` is the table that DECIDES who may see which
      // rows of every scope table, so writing to it is the most privileged
      // operation the engine exposes — strictly more powerful than writing to
      // any table it governs.
      //
      // Only an admin mints a grant, whatever account the grant names.
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const { user: admin } = await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO clients (id, name) VALUES ('c1', 'Acme')")

      // AND: An admin can mint a grant — the POSITIVE CONTROL. It proves the
      // route is mounted, the app is multi-tenant-configured, the payload shape
      // validates, and `clients` is a legal scope table. Without it a 404 below
      // would be indistinguishable from "this endpoint rejects everybody" or "the config was
      // wrong".
      const byAdmin = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: admin.id,
            table_slug: 'clients',
            record_ids: ['c1'],
            role: 'customer-admin',
          },
        },
      })
      expect(byAdmin.status()).toBe(201)

      // WHEN: A plain signed-up user — no admin tier, no elevation of any kind —
      // grants ITSELF customer-admin over the same record. The only input that
      // differs from the control is who is holding the session.
      const { user: attacker } = await createAuthenticatedUser({
        email: 'attacker@example.com',
        password: 'AttackerPass123!',
        name: 'Attacker',
      })
      const byAttacker = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: attacker.id,
            table_slug: 'clients',
            record_ids: ['c1'],
            role: 'customer-admin',
          },
        },
      })

      // THEN: Denied with 404 rather than 403, so an unauthorized caller learns nothing about what
      // exists. S1: anti-enumeration — an authz denial is 404, never 403.
      expect(byAttacker.status()).toBe(404)

      // AND: No row was written. The status line alone would be satisfied by a
      // handler that inserted the grant and then answered 404. Reading the table directly is the
      // only channel that distinguishes the two.
      //
      // `system.user_access`, schema-qualified: the junction lives in the
      // `system` schema (infrastructure/database/drizzle/schema/user-access.ts
      // declares it via `systemSchema.table(...)`), so an unqualified name does
      // not resolve. Bound via `$1` rather than interpolated, matching the
      // working sibling queries in specs/account/account-deletion.spec.ts.
      const grants = await executeQuery('SELECT id FROM system.user_access WHERE user_id = $1', [
        attacker.id,
      ])
      expect(grants.rows).toHaveLength(0)

      // AND: That same query DOES find the admin's grant — a positive control
      // on the query itself, not on the product. An empty result set proves
      // nothing unless the identical statement is known to return rows when
      // rows exist: a mistyped relation, a wrong schema or a stale column would
      // otherwise read as "no escalation happened" forever.
      const adminGrants = await executeQuery(
        'SELECT id FROM system.user_access WHERE user_id = $1',
        [admin.id]
      )
      expect(adminGrants.rows).toHaveLength(1)
    }
  )

  test(
    'APP-TABLES-USERACCESS-010: a non-admin cannot enumerate the grant table',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signUp,
    }) => {
      // GIVEN: A grant table holding a real grant minted by an admin.
      //
      // The listing holds the full access-control matrix, so it is the admin's alone, as minting
      // is.
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)

      const granteeId = await signUpGrantee(signUp, 'Rose Chevalier')
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO clients (id, name) VALUES ('c1', 'Acme')")
      const seeded = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: granteeId,
            table_slug: 'clients',
            record_ids: ['c1'],
            role: 'customer-admin',
          },
        },
      })
      expect(seeded.status()).toBe(201)

      // AND: The admin can read that grant back — the POSITIVE CONTROL. It proves the listing route
      // works and has something to show, so the denial below is about the caller and not about an
      // empty or broken endpoint.
      const byAdmin = await request.get('/api/tables/user_access/records')
      expect(byAdmin.status()).toBe(200)
      expect((await byAdmin.json()).records.length).toBeGreaterThan(0)

      // WHEN: A plain signed-up user asks for the same listing.
      await createAuthenticatedUser({
        email: 'snooper@example.com',
        password: 'SnooperPass123!',
        name: 'Snooper',
      })
      const bySnooper = await request.get('/api/tables/user_access/records')

      // THEN: Denied with 404, matching the create-side verdict. S1: anti-enumeration — an authz
      // denial is 404, never 403.
      expect(bySnooper.status()).toBe(404)

      // AND: naming its OWN address does not open the listing either. The
      // `user_email` filter is caller-supplied, exactly like `user_id`, so it
      // is never a substitute for the admin gate.
      const ownGrants = await request.get(
        `/api/tables/user_access/records?user_email=${encodeURIComponent('snooper@example.com')}`
      )
      expect(ownGrants.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-USERACCESS-011: a value the database refuses answers the sanitized error of a refused value, carrying no database text',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a multi-tenant app on PostgreSQL, and an admin
      await startServerWithSchema({
        name: 'access-app',
        auth: scopedAuth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
      } as never)
      const { user: admin } = await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO clients (id, name) VALUES ('c1', 'Acme')")

      // AND (control): a well-formed grant is stored — the admin grants herself
      // the client, so the only bound account id is hers
      const stored = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: admin.id,
            table_slug: 'clients',
            record_ids: ['c1'],
            role: 'customer-admin',
          },
        },
      })
      expect(stored.status()).toBe(201)

      // WHEN: she mints a grant whose record id holds a NUL character, which
      // passes validation and which PostgreSQL refuses to store in a text column
      const minted = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: admin.id,
            table_slug: 'clients',
            record_ids: ['c1\u0000'],
            role: 'customer-admin',
          },
        },
      })

      // AND: she lists the grants of a user id holding the same character
      const listed = await request.get('/api/tables/user_access/records?user_id=u%00')

      // THEN: both answer the sanitized refusal of a value, and neither echoes
      // the database — no SQL, no bound values, no driver message
      for (const response of [minted, listed]) {
        expect(response.status()).toBe(400)
        const body = (await response.json()) as Record<string, unknown>
        expect(body).toMatchObject({ success: false, code: 'VALIDATION_ERROR' })
        const wire = JSON.stringify(body)
        expect(wire).not.toMatch(/byte sequence|UTF8|0x00|user_access|insert into|select|params/i)
        // AND: no bound value comes back — the admin is both the grantee and the granter
        expect(wire).not.toContain(admin.id)
      }
    }
  )

  test(
    'APP-TABLES-USERACCESS-012: on a scope table, reading one record by its generated text id answers the record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a portal whose `projects` table is scoped, so its ids are
      // generated text, and an admin who created one project
      await startServerWithSchema(scopedProjectsApp)
      await createAuthenticatedAdmin()
      const id = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })

      // AND (control): the listing returns that project under that id — the
      // record exists and the admin may read it
      const listed = await request.get('/api/tables/projects/records')
      expect(listed.status()).toBe(200)
      const { records } = (await listed.json()) as { records: ReadonlyArray<{ id: string }> }
      expect(records.map((record) => record.id)).toEqual([id])

      // WHEN: the admin reads that one record by its id — the call a record
      // page, an edit form and a relationship picker all make
      const read = await request.get(`/api/tables/projects/records/${id}`)

      // THEN: it answers the record, exactly as it would for an integer id
      expect(read.status()).toBe(200)
      const body = (await read.json()) as { id: string; fields: Record<string, unknown> }
      expect(body.id).toBe(id)
      expect(body.fields).toMatchObject({ name: 'Harbour refit', stage: 'Survey' })

      // AND: an id of the same shape that names no project still answers 404 —
      // the route decides on existence, not on the id's spelling
      const missing = await request.get(
        '/api/tables/projects/records/0123456789abcdef0123456789abcdef'
      )
      expect(missing.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-USERACCESS-013: on a scope table, updating and deleting one record by its generated text id succeed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: two projects on the scoped table — one to edit, one to delete
      await startServerWithSchema(scopedProjectsApp)
      await createAuthenticatedAdmin()
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })

      // WHEN: the admin moves the refit to its next stage
      const patched = await request.patch(`/api/tables/projects/records/${refit}`, {
        data: { fields: { stage: 'Works' } },
      })

      // THEN: the update is accepted and stored
      expect(patched.status()).toBe(200)
      const listed = await request.get('/api/tables/projects/records')
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ id: string; fields: { stage?: string } }>
      }
      expect(records.find((record) => record.id === refit)?.fields.stage).toBe('Works')

      // WHEN: the admin deletes the lighting project
      const deleted = await request.delete(`/api/tables/projects/records/${lighting}`)

      // THEN: the delete is accepted and the project leaves the listing, while
      // the refit stays
      expect(deleted.status()).toBe(204)
      const after = await request.get('/api/tables/projects/records')
      const remaining = (await after.json()) as { records: ReadonlyArray<{ id: string }> }
      expect(remaining.records.map((record) => record.id)).toEqual([refit])
    }
  )

  test(
    'APP-TABLES-USERACCESS-014: on a scope table, a batch update names its records by their generated text ids and updates them',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: two scoped projects still at the quote stage
      await startServerWithSchema(scopedProjectsApp)
      await createAuthenticatedAdmin()
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Quote' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })

      // WHEN: the admin signs both quotes off in one batch
      const batch = await request.patch('/api/tables/projects/records/batch', {
        data: {
          records: [
            { id: refit, fields: { stage: 'Signed' } },
            { id: lighting, fields: { stage: 'Signed' } },
          ],
        },
      })

      // THEN: the batch reports both records updated — not a 200 that silently
      // skipped every id it did not recognise as a key
      expect(batch.status()).toBe(200)
      expect(await batch.json()).toMatchObject({ updated: 2 })

      // AND: both projects read back signed
      const listed = await request.get('/api/tables/projects/records')
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ fields: { stage?: string } }>
      }
      expect(records.map((record) => record.fields.stage)).toEqual(['Signed', 'Signed'])
    }
  )

  test(
    'APP-TABLES-USERACCESS-015: an edit page for a scoped record opens on its values and saves without scripts',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the portal with an edit page bound to one project by the id in
      // its URL, and an admin who created that project
      await startServerWithSchema({
        ...scopedProjectsApp,
        pages: [
          {
            name: 'edit-project',
            path: '/projects/:id/edit',
            meta: { lang: 'en-GB', title: 'Edit project', description: 'Edit one project' },
            components: [
              {
                type: 'form',
                props: { id: 'edit-project-form' },
                dataSource: { table: 'projects', mode: 'single', param: 'id' },
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'projects',
                  submitLabel: 'Save project',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const id = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })

      // WHEN: the admin opens the project's edit page
      await page.goto(`/projects/${id}/edit`)

      // THEN: the form is bound to the project — its fields hold the current values
      const form = page.locator('#edit-project-form')
      await expect(form.getByLabel('Stage')).toHaveValue('Survey')
      await expect(form.getByLabel('Name')).toHaveValue('Harbour refit')

      // WHEN: the edit is saved the way a form posts without scripts — to the
      // record's own update address, keyed by the text id
      const saved = await request.post(`/api/tables/projects/records/${id}/update`, {
        form: { stage: 'Works', _redirect: `/projects/${id}/edit` },
        maxRedirects: 0,
      })

      // THEN: the save redirects back rather than answering a 404 page, and the
      // new stage is stored
      expect(saved.status()).toBe(302)
      const read = await request.get('/api/tables/projects/records')
      const { records } = (await read.json()) as {
        records: ReadonlyArray<{ fields: { stage?: string } }>
      }
      expect(records[0]?.fields.stage).toBe('Works')
    }
  )

  test(
    'APP-TABLES-USERACCESS-016: an admin reads one grant by its id, and an id naming no grant answers 404',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a portal holding one grant over one project
      await startServerWithSchema(grantedPortalApp)
      const { user: admin } = await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const grantId = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [refit],
        role: 'client',
      })

      // WHEN: the admin reads that grant by its id
      const read = await request.get(`/api/tables/user_access/records/${grantId}`)

      // THEN: it answers the grant in the same envelope the listing uses
      expect(read.status()).toBe(200)
      expect(decodeOrThrow(userAccessRecordSchema)(await read.json())).toMatchObject({
        id: grantId,
        fields: {
          user_id: nadia.id,
          table_slug: 'projects',
          record_ids: [refit],
          role: 'client',
          created_by: admin.id,
        },
      })

      // AND: a grant id that names nothing answers 404
      const missing = await request.get(
        '/api/tables/user_access/records/00000000-0000-0000-0000-00000000dead'
      )
      expect(missing.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-USERACCESS-017: an admin changes the records a grant names, and the account reads what the grant now names',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: two projects, and Nadia granted the refit only
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const grantId = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [refit],
        role: 'client',
      })

      // AND (control): Nadia reads the refit and nothing else
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      expect(await projectNamesListed(request)).toEqual(['Harbour refit'])

      // WHEN: the admin moves her grant from the refit to the lighting project
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const moved = await request.patch(`/api/tables/user_access/records/${grantId}`, {
        data: { fields: { record_ids: [lighting] } },
      })

      // THEN: the grant answers its new records, keeping its account and table
      expect(moved.status()).toBe(200)
      expect(await moved.json()).toMatchObject({
        id: grantId,
        fields: {
          user_id: nadia.id,
          table_slug: 'projects',
          record_ids: [lighting],
          role: 'client',
        },
      })

      // AND: on her next request Nadia reads the lighting project, not the refit
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      expect(await projectNamesListed(request)).toEqual(['Quayside lighting'])

      // AND: the same validation as minting applies to a change — an undeclared
      // role, an empty record list, and a change of account or table are refused,
      // and leave the grant as it was
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      for (const fields of [
        { role: 'superadmin' },
        { record_ids: [] },
        { user_id: '00000000-0000-0000-0000-000000000181' },
        { table_slug: 'clients' },
      ]) {
        const refused = await request.patch(`/api/tables/user_access/records/${grantId}`, {
          data: { fields },
        })
        expect(refused.status()).toBe(400)
      }
      const kept = await request.get(`/api/tables/user_access/records/${grantId}`)
      expect(await kept.json()).toMatchObject({
        fields: {
          user_id: nadia.id,
          table_slug: 'projects',
          record_ids: [lighting],
          role: 'client',
        },
      })
    }
  )

  test(
    'APP-TABLES-USERACCESS-018: an admin revokes a grant, and the account loses the records it named on its next request',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Nadia holds two grants — the refit as a client, the lighting
      // project as a reviewer — so revoking one leaves a positive control she can
      // still read
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const refitGrant = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [refit],
        role: 'client',
      })
      await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [lighting],
        role: 'reviewer',
      })
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])

      // WHEN: the admin revokes her grant over the refit — she has left that project
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const revoked = await request.delete(`/api/tables/user_access/records/${refitGrant}`)

      // THEN: the revocation is accepted and the grant is gone, not hidden: it
      // answers 404 and the listing no longer carries it
      expect(revoked.status()).toBe(204)
      expect((await request.get(`/api/tables/user_access/records/${refitGrant}`)).status()).toBe(
        404
      )
      const listed = await request.get(`/api/tables/user_access/records?user_id=${nadia.id}`)
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ id: string; fields: { record_ids: readonly string[] } }>
      }
      expect(records.map((record) => record.fields.record_ids)).toEqual([[lighting]])

      // AND: the row is erased, not soft-deleted — a revoked grant leaves nothing
      // a later query could resurrect
      const stored = await executeQuery('SELECT id FROM system.user_access WHERE id = $1', [
        refitGrant,
      ])
      expect(stored.rows).toHaveLength(0)

      // AND: on her next request Nadia reads the lighting project only
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      expect(await projectNamesListed(request)).toEqual(['Quayside lighting'])
    }
  )

  test(
    'APP-TABLES-USERACCESS-019: a non-admin can neither read, change nor revoke a grant, and the grant is left as it was',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a grant over the refit held by Nadia
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const grantId = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [refit],
        role: 'client',
      })

      // AND (control): the admin reads that grant — the route works and the grant exists
      expect((await request.get(`/api/tables/user_access/records/${grantId}`)).status()).toBe(200)

      // WHEN: Nadia — the grant's own holder, and no admin — reads it, widens it
      // to the other project, and revokes it
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      const read = await request.get(`/api/tables/user_access/records/${grantId}`)
      const widened = await request.patch(`/api/tables/user_access/records/${grantId}`, {
        data: { fields: { record_ids: [refit, lighting] } },
      })
      const revoked = await request.delete(`/api/tables/user_access/records/${grantId}`)

      // THEN: each answers 404, never 403 and never the grant
      // S1: anti-enumeration — an authz denial is 404, never 403.
      expect(read.status()).toBe(404)
      expect(widened.status()).toBe(404)
      expect(revoked.status()).toBe(404)

      // AND: the grant is untouched — a refusal writes nothing
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const kept = await request.get(`/api/tables/user_access/records/${grantId}`)
      expect(kept.status()).toBe(200)
      expect(await kept.json()).toMatchObject({ fields: { record_ids: [refit], role: 'client' } })
    }
  )

  test(
    'APP-TABLES-USERACCESS-020: an admin lists who holds a grant over one record, by table and record id',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: two accounts granted the refit (one of them in a grant naming both
      // projects), and a third granted the lighting project only
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      const { user: tomas } = await signUp(CLIENT_TOMAS)
      const { user: ana } = await signUp(CLIENT_ANA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const both = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [lighting, refit],
        role: 'client',
      })
      const refitOnly = await mintGrant(request, {
        user_id: tomas.id,
        table_slug: 'projects',
        record_ids: [refit],
        role: 'client',
      })
      await mintGrant(request, {
        user_id: ana.id,
        table_slug: 'projects',
        record_ids: [lighting],
        role: 'client',
      })

      // WHEN: the admin asks who holds a grant over the refit
      const listed = await request.get(
        `/api/tables/user_access/records?table_slug=projects&record_id=${refit}`
      )

      // THEN: exactly the two grants naming the refit come back
      expect(listed.status()).toBe(200)
      const { records } = (await listed.json()) as { records: ReadonlyArray<{ id: string }> }
      expect(records.map((record) => record.id).toSorted()).toEqual([both, refitOnly].toSorted())
    }
  )

  test(
    'APP-TABLES-USERACCESS-021: an admin lists one account’s grants by its email address, matched without regard to case',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: two client accounts, each holding a grant over the refit, and
      // Nadia holding a second grant, as a reviewer, over the lighting project
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      const { user: tomas } = await signUp(CLIENT_TOMAS)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const nadiaRefit = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [refit],
        role: 'client',
      })
      const nadiaLighting = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [lighting],
        role: 'reviewer',
      })
      await mintGrant(request, {
        user_id: tomas.id,
        table_slug: 'projects',
        record_ids: [refit],
        role: 'client',
      })

      // WHEN: the admin asks for the grants of Nadia's address, written in the
      // capitals an operator might type it with
      const listed = await request.get(
        `/api/tables/user_access/records?user_email=${encodeURIComponent('Nadia.Client@QuaysideGroup.example')}`
      )

      // THEN: exactly Nadia's two grants come back, oldest first — and Tomas's
      // grant over the same refit does not
      expect(listed.status()).toBe(200)
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ id: string; fields: { user_id: string } }>
      }
      expect(records.map((record) => record.id)).toEqual([nadiaRefit, nadiaLighting])
      expect(records.every((record) => record.fields.user_id === nadia.id)).toBe(true)

      // AND: the address narrows alongside the other filters rather than
      // replacing them
      const narrowed = await request.get(
        `/api/tables/user_access/records?user_email=${encodeURIComponent(CLIENT_NADIA.email)}&record_id=${lighting}`
      )
      expect(narrowed.status()).toBe(200)
      const { records: lightingOnly } = (await narrowed.json()) as {
        records: ReadonlyArray<{ id: string }>
      }
      expect(lightingOnly.map((record) => record.id)).toEqual([nadiaLighting])

      // AND: an address no account holds is an empty list, not an error — the
      // caller is an admin, so there is nothing to hide about who exists
      const unknown = await request.get(
        `/api/tables/user_access/records?user_email=${encodeURIComponent('nobody@quaysidegroup.example')}`
      )
      expect(unknown.status()).toBe(200)
      expect(await unknown.json()).toEqual({ records: [] })
    }
  )

  test(
    'APP-TABLES-USERACCESS-022: each listed grant names its account by email and name, and its records by their display value',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Nadia granted the refit and the lighting project in one grant
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const nadiaGrant = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [lighting, refit],
        role: 'client',
      })
      // AND: two grants no road mints any more (APP-TABLES-USERACCESS-026 and
      // -027) but a database may hold, so they are stored directly: Nadia granted, as a reviewer, a
      // record id no project carries beside the refit, and a grant over the refit for an account id
      // that names no account
      const missingRecord = '0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f'
      const legacyGrant = async (grant: {
        readonly userId: string
        readonly recordIds: readonly string[]
        readonly role: string
      }): Promise<string> => {
        const inserted = await executeQuery(
          `${userAccessInsert('postgres', { ...grant, tableSlug: 'projects' })} RETURNING id`
        )
        return String((inserted.rows[0] as { id: string }).id)
      }
      const staleGrant = await legacyGrant({
        userId: nadia.id,
        recordIds: [missingRecord, refit],
        role: 'reviewer',
      })
      const orphanGrant = await legacyGrant({
        userId: '00000000-0000-0000-0000-000000000214',
        recordIds: [refit],
        role: 'client',
      })

      // WHEN: the admin lists the grants of the projects table
      const listed = await request.get('/api/tables/user_access/records?table_slug=projects')

      // THEN: the listing matches its published contract
      expect(listed.status()).toBe(200)
      const { records } = decodeOrThrow(userAccessListResponseSchema)(await listed.json())
      const byId = new Map(records.map((record) => [record.id, record.fields]))

      // AND: Nadia's grant names her by address and by name, and each record by
      // the project's name, in the order of `record_ids`
      expect(byId.get(nadiaGrant)).toMatchObject({
        user_id: nadia.id,
        user_email: CLIENT_NADIA.email,
        user_name: CLIENT_NADIA.name,
        record_ids: [lighting, refit],
        record_labels: ['Quayside lighting', 'Harbour refit'],
      })

      // AND: a record id no project carries is labelled by the id itself, so
      // the grant still reads as naming SOMETHING rather than nothing
      expect(byId.get(staleGrant)?.record_labels).toEqual([missingRecord, 'Harbour refit'])

      // AND: a grant whose account does not exist carries no address and no
      // name — never another account's, and never an empty string
      const orphan = byId.get(orphanGrant)
      expect(orphan?.record_labels).toEqual(['Harbour refit'])
      expect(orphan).not.toHaveProperty('user_email')
      expect(orphan).not.toHaveProperty('user_name')
    }
  )

  test(
    'APP-TABLES-USERACCESS-024: a scope table whose first text field is write-only labels a granted record with its first readable text field, never with the write-only value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: lockers a client is granted, whose FIRST text field is the
      // locker's door code — write-only, so no role ever reads it back — and
      // whose second text field is the locker's name
      await startServerWithSchema({
        name: 'quayside-lockers',
        auth: {
          strategies: [{ type: 'emailAndPassword' as const }],
          roles: [{ name: 'client' }],
          scopeTables: ['lockers'],
        },
        tables: [
          {
            id: 1,
            name: 'lockers',
            fields: [
              { id: 1, name: 'door_code', type: 'single-line-text' as const, writeOnly: true },
              { id: 2, name: 'name', type: 'single-line-text' as const },
            ],
            permissions: { read: ['admin'], create: ['admin'] },
          },
        ],
      })
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const created = await request.post('/api/tables/lockers/records', {
        data: { fields: { door_code: '4471-0098', name: 'Pier 3 locker' } },
      })
      expect(created.status()).toBe(201)
      const locker = ((await created.json()) as { id: string }).id
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const lockerGrant = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'lockers',
        record_ids: [locker],
        role: 'client',
      })

      // WHEN: the admin lists the grants of the lockers table
      const listed = await request.get('/api/tables/user_access/records?table_slug=lockers')

      // THEN: the locker is labelled by its name, the first text field anyone may read
      expect(listed.status()).toBe(200)
      const { records } = decodeOrThrow(userAccessListResponseSchema)(await listed.json())
      expect(records.find((record) => record.id === lockerGrant)?.fields.record_labels).toEqual([
        'Pier 3 locker',
      ])

      // AND: the door code appears nowhere in the answer, not even to the admin
      expect(await listed.text()).not.toContain('4471-0098')
    }
  )

  test(
    'APP-TABLES-USERACCESS-025: on PostgreSQL, a many-to-many relationship to a scope table starts and links records by their text ids',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: projects listed in auth.scopeTables — keyed by generated text —
      // and tasks that can span several of them
      // WHEN: the app starts on PostgreSQL
      await startServerWithSchema(
        {
          ...scopedProjectsApp,
          tables: [
            {
              ...scopedProjectsApp.tables[0]!,
              permissions: { read: ['admin'], create: ['admin'] },
            },
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' as const },
                {
                  id: 2,
                  name: 'projects',
                  type: 'relationship' as const,
                  relatedTable: 'projects',
                  relationType: 'many-to-many' as const,
                },
              ],
              permissions: { read: ['admin'], create: ['admin'] },
            },
          ],
        },
        { databaseEngine: 'postgres' }
      )
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })

      // AND: a task is linked to both projects
      const created = await request.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Book the crane for both sites', projects: [refit, lighting] } },
      })

      // THEN: the task is created, and reads back linked to both projects by their text ids
      expect(created.status()).toBe(201)
      const task = ((await created.json()) as { id: string | number }).id
      const read = await request.get(`/api/tables/tasks/records/${task}`)
      expect(read.status()).toBe(200)
      const { fields } = (await read.json()) as { fields: { projects: readonly unknown[] } }
      expect(fields.projects.map(String).toSorted()).toEqual([refit, lighting].toSorted())
    }
  )

  test(
    'APP-TABLES-USERACCESS-023: on an app that declares no scope tables, an admin’s grant listing is empty and everyone else still gets 404',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: an app with accounts and roles but no `auth.scopeTables`, so no
      // grant can ever exist on it
      await startServerWithSchema({
        name: 'unscoped-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' as const }],
          roles: [{ name: 'client' }],
        },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
          },
        ],
      })
      await createAuthenticatedAdmin(PORTAL_ADMIN)

      // WHEN: the admin lists the grants, for everyone and for one address
      const all = await request.get('/api/tables/user_access/records')
      const forOne = await request.get(
        `/api/tables/user_access/records?user_email=${encodeURIComponent(PORTAL_ADMIN.email)}`
      )

      // THEN: both answer the true state, an empty list, rather than an error a
      // reader would have to interpret
      expect(all.status()).toBe(200)
      expect(await all.json()).toEqual({ records: [] })
      expect(forOne.status()).toBe(200)
      expect(await forOne.json()).toEqual({ records: [] })

      // AND: minting a grant is still refused — there is no table it could cover
      const minted = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: '00000000-0000-0000-0000-000000000215',
            table_slug: 'projects',
            record_ids: ['1'],
            role: 'client',
          },
        },
      })
      expect(minted.status()).toBe(404)

      // AND: a non-admin still learns nothing: the listing is the same 404 as
      // on an app that does declare scope tables
      await createAuthenticatedUser({
        email: 'snooper@example.com',
        password: 'SnooperPass123!',
        name: 'Snooper',
      })
      const bySnooper = await request.get('/api/tables/user_access/records')
      expect(bySnooper.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-USERACCESS-026: minting a grant for a user_id that names no account answers 400 naming user_id, and stores nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a portal with one project, and Nadia's real account
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })

      // WHEN: the admin mints a grant over the refit for an id no account holds —
      // a typo, or an account erased since the form was opened
      const minted = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: 'no-such-account-7f3a',
            table_slug: 'projects',
            record_ids: [refit],
            role: 'client',
          },
        },
      })

      // THEN: the grant is refused as a value the caller must fix, naming the field
      expect(minted.status()).toBe(400)
      expect(await minted.json()).toMatchObject({
        success: false,
        code: 'VALIDATION_ERROR',
        field: 'user_id',
      })

      // AND: nothing was stored
      const listed = await request.get('/api/tables/user_access/records?table_slug=projects')
      expect(await listed.json()).toEqual({ records: [] })

      // AND (control): the same grant for Nadia's real account is minted, so the
      // refusal above was about the account and nothing else in the body
      const forNadia = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: nadia.id,
            table_slug: 'projects',
            record_ids: [refit],
            role: 'client',
          },
        },
      })
      expect(forNadia.status()).toBe(201)
    }
  )

  test(
    'APP-TABLES-USERACCESS-027: minting or changing a grant whose record_ids names an id that is no record of table_slug answers 400 naming record_ids and the id, and stores nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a portal with one project, and Nadia's account
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })

      // WHEN: the admin grants Nadia the refit and an id no project carries
      const missing = '0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f'
      const minted = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: nadia.id,
            table_slug: 'projects',
            record_ids: [refit, missing],
            role: 'client',
          },
        },
      })

      // THEN: the grant is refused, naming the field and the id that names nothing
      expect(minted.status()).toBe(400)
      const body = (await minted.json()) as Record<string, unknown>
      expect(body).toMatchObject({ success: false, code: 'VALIDATION_ERROR', field: 'record_ids' })
      expect(String(body.message)).toContain(missing)

      // AND: nothing was stored — not even the refit, which does exist
      const listed = await request.get(`/api/tables/user_access/records?user_id=${nadia.id}`)
      expect(await listed.json()).toEqual({ records: [] })

      // AND (control): the refit alone is minted, so the refusal was about the
      // missing id and nothing else in the body
      const refitOnly = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: nadia.id,
            table_slug: 'projects',
            record_ids: [refit],
            role: 'client',
          },
        },
      })
      expect(refitOnly.status()).toBe(201)

      // WHEN: the admin changes that grant to name the missing id beside the refit
      const grantId = decodeOrThrow(userAccessRecordSchema)(await refitOnly.json()).id
      const changed = await request.patch(`/api/tables/user_access/records/${grantId}`, {
        data: { fields: { record_ids: [refit, missing] } },
      })

      // THEN: a change is held to the same rule — refused, naming the field, and
      // the grant still names the refit alone
      expect(changed.status()).toBe(400)
      expect(await changed.json()).toMatchObject({ code: 'VALIDATION_ERROR', field: 'record_ids' })
      const kept = await request.get(`/api/tables/user_access/records/${grantId}`)
      expect(await kept.json()).toMatchObject({ fields: { record_ids: [refit] } })
    }
  )

  test(
    'APP-TABLES-USERACCESS-028: minting a grant for an account, table and role that already hold one adds the records to that grant, answered 200, instead of storing a second grant',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a portal with two projects, and Nadia granted the refit as a client
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const asClient = (recordIds: readonly string[]) =>
        request.post('/api/tables/user_access/records', {
          data: {
            fields: {
              user_id: nadia.id,
              table_slug: 'projects',
              record_ids: recordIds,
              role: 'client',
            },
          },
        })
      const first = await asClient([refit])
      expect(first.status()).toBe(201)
      const grantId = decodeOrThrow(userAccessRecordSchema)(await first.json()).id

      // WHEN: the admin grants her the lighting project and the refit again, as a
      // client — the Grant button pressed for a project she partly holds
      const merged = await asClient([lighting, refit])

      // THEN: the records join the grant she holds, the refit not repeated, and
      // the answer is that grant — nothing was created
      expect(merged.status()).toBe(200)
      expect(decodeOrThrow(userAccessRecordSchema)(await merged.json())).toMatchObject({
        id: grantId,
        fields: { user_id: nadia.id, record_ids: [refit, lighting], role: 'client' },
      })

      // WHEN: the same grant is pressed once more — a double click
      const again = await asClient([lighting])

      // THEN: it answers the same grant, unchanged
      expect(again.status()).toBe(200)
      expect(decodeOrThrow(userAccessRecordSchema)(await again.json())).toMatchObject({
        id: grantId,
        fields: { record_ids: [refit, lighting] },
      })

      // AND: a grant under another role is a grant of its own
      const asReviewer = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: nadia.id,
            table_slug: 'projects',
            record_ids: [refit],
            role: 'reviewer',
          },
        },
      })
      expect(asReviewer.status()).toBe(201)

      // AND: Nadia holds exactly two grants, one per role
      const listed = await request.get(`/api/tables/user_access/records?user_id=${nadia.id}`)
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ id: string; fields: { role: string; record_ids: string[] } }>
      }
      expect(records.map((record) => [record.fields.role, record.fields.record_ids])).toEqual([
        ['client', [refit, lighting]],
        ['reviewer', [refit]],
      ])
      expect(records[0]?.id).toBe(grantId)

      // AND: she reads both projects on her next request
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])
    }
  )

  test(
    'APP-TABLES-USERACCESS-029: changing a grant to a role the account already holds on that table merges its records into the grant held under that role, answered 200 with that grant, and the changed grant is gone',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a portal with two projects, and Nadia granted the refit as a client
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const heldId = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [refit],
        role: 'client',
      })

      // AND (control): a change to a role she holds no grant under changes the
      // grant in place — same id, new role — so the merge below is about the
      // role she already holds and nothing else in the request
      const toReviewer = await request.patch(`/api/tables/user_access/records/${heldId}`, {
        data: { fields: { role: 'reviewer' } },
      })
      expect(toReviewer.status()).toBe(200)
      expect(decodeOrThrow(userAccessRecordSchema)(await toReviewer.json())).toMatchObject({
        id: heldId,
        fields: { record_ids: [refit], role: 'reviewer' },
      })

      // AND: a second grant, as a client, over the lighting project and the refit
      const changedId = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [lighting, refit],
        role: 'client',
      })

      // WHEN: the admin changes that client grant to reviewer — the role her
      // first grant already holds over the same table
      const merged = await request.patch(`/api/tables/user_access/records/${changedId}`, {
        data: { fields: { role: 'reviewer' } },
      })

      // THEN: the answer is the grant she already held as a reviewer, its records
      // joined by the changed grant's, the refit not repeated
      expect(merged.status()).toBe(200)
      expect(decodeOrThrow(userAccessRecordSchema)(await merged.json())).toMatchObject({
        id: heldId,
        fields: { user_id: nadia.id, record_ids: [refit, lighting], role: 'reviewer' },
      })

      // AND: the changed grant no longer exists
      const gone = await request.get(`/api/tables/user_access/records/${changedId}`)
      expect(gone.status()).toBe(404)

      // AND: Nadia holds exactly one grant over the table, one per role
      const listed = await request.get(`/api/tables/user_access/records?user_id=${nadia.id}`)
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ id: string; fields: { role: string; record_ids: string[] } }>
      }
      expect(
        records.map((record) => [record.id, record.fields.role, record.fields.record_ids])
      ).toEqual([[heldId, 'reviewer', [refit, lighting]]])

      // AND: she reads both projects on her next request
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])
    }
  )

  test(
    'APP-TABLES-USERACCESS-030: a record in the trash is no grantable record — minting or changing a grant to name it answers 400 naming record_ids — while a grant over a record trashed later is kept, and a restore brings the access back',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a portal with two projects, the lighting project in the trash, and
      // Nadia's account
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const trashed = await request.delete(`/api/tables/projects/records/${lighting}`)
      expect(trashed.ok()).toBe(true)
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })

      // WHEN: the admin grants Nadia the trashed project
      const minted = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: nadia.id,
            table_slug: 'projects',
            record_ids: [lighting],
            role: 'client',
          },
        },
      })

      // THEN: it is refused as a record id that names no record, naming the id
      expect(minted.status()).toBe(400)
      const body = (await minted.json()) as Record<string, unknown>
      expect(body).toMatchObject({ success: false, code: 'VALIDATION_ERROR', field: 'record_ids' })
      expect(String(body.message)).toContain(lighting)

      // AND: nothing was stored
      const none = await request.get(`/api/tables/user_access/records?user_id=${nadia.id}`)
      expect(await none.json()).toEqual({ records: [] })

      // AND (control): the refit, which is not in the trash, is granted
      const grantId = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [refit],
        role: 'client',
      })

      // WHEN: the admin changes that grant to name the trashed project too
      const changed = await request.patch(`/api/tables/user_access/records/${grantId}`, {
        data: { fields: { record_ids: [refit, lighting] } },
      })

      // THEN: the change is refused the same way, and the grant still names the
      // refit alone
      expect(changed.status()).toBe(400)
      expect(await changed.json()).toMatchObject({ code: 'VALIDATION_ERROR', field: 'record_ids' })
      const kept = await request.get(`/api/tables/user_access/records/${grantId}`)
      expect(await kept.json()).toMatchObject({ fields: { record_ids: [refit] } })

      // WHEN: the refit itself goes to the trash after it was granted
      const refitTrashed = await request.delete(`/api/tables/projects/records/${refit}`)
      expect(refitTrashed.ok()).toBe(true)

      // THEN: the grant is left as it was — trashing a record revokes nothing
      const stillHeld = await request.get(`/api/tables/user_access/records/${grantId}`)
      expect(await stillHeld.json()).toMatchObject({ fields: { record_ids: [refit] } })

      // WHEN: the admin restores the refit
      const restored = await request.post(`/api/tables/projects/records/${refit}/restore`)
      expect(restored.status()).toBe(200)

      // THEN: Nadia reads it again on her next request, through the grant she kept
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      expect(await projectNamesListed(request)).toEqual(['Harbour refit'])
    }
  )

  test(
    'APP-TABLES-USERACCESS-031: on a table with no field rules, a reader admitted only through a grant lists exactly the granted records, never every record the row rule passes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a portal whose projects open to the `client` role only, under a
      // row rule that passes every project not archived. No field rule: the
      // role defaults decide which fields a reader sees. Nadia's own account
      // role may not open the table; a grant gives her `client` on two projects.
      await startServerWithSchema({
        ...scopedProjectsApp,
        tables: [
          {
            ...scopedProjectsApp.tables[0]!,
            permissions: { read: ['admin', 'client'], create: ['admin'], update: ['admin'] },
            rowLevelPermissions: {
              read: { when: { field: 'stage', operator: 'neq' as const, value: 'Archived' } },
            },
          },
        ],
      })
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const resurfacing = await createProject(request, {
        name: 'Dock 4 resurfacing',
        stage: 'Build',
      })
      await createProject(request, { name: 'Old ferry ramp', stage: 'Archived' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [refit, lighting],
        role: 'client',
      })

      // AND (control): the admin, whom no rule holds, lists all four projects
      expect(await projectNamesListed(request)).toEqual([
        'Dock 4 resurfacing',
        'Harbour refit',
        'Old ferry ramp',
        'Quayside lighting',
      ])

      // WHEN: Nadia lists the projects
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      const listed = await projectNamesListed(request)

      // THEN: she lists the two projects her grant names, not the third project
      // the row rule passes: her grant's role counts on the records it names only
      expect(listed).toEqual(['Harbour refit', 'Quayside lighting'])

      // AND: a project the row rule passes but her grant does not name answers
      // as a record that does not exist, while a granted one opens
      const ungranted = await request.get(`/api/tables/projects/records/${resurfacing}`)
      expect(ungranted.status()).toBe(404)
      const granted = await request.get(`/api/tables/projects/records/${refit}`)
      expect(granted.status()).toBe(200)
      expect(await granted.json()).toMatchObject({ fields: { name: 'Harbour refit' } })
    }
  )

  test(
    'APP-TABLES-USERACCESS-032: a scope table renamed in the config under the id its author wrote keeps its grants: an account granted one record still reads it, and only it, under the new name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: two projects, and Nadia granted the refit only
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
      const lighting = await createProject(request, { name: 'Quayside lighting', stage: 'Quote' })
      const { user: nadia } = await signUp(CLIENT_NADIA)
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const grantId = await mintGrant(request, {
        user_id: nadia.id,
        table_slug: 'projects',
        record_ids: [refit],
        role: 'client',
      })

      // AND (control): before the rename Nadia reads the refit and not the lighting
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      expect((await request.get(`/api/tables/projects/records/${refit}`)).status()).toBe(200)
      expect((await request.get(`/api/tables/projects/records/${lighting}`)).status()).toBe(404)

      // WHEN: the portal renames its table `engagements`, under the id 1 it
      // wrote, everywhere the config names it, and starts again on the same database
      const projects = grantedPortalApp.tables[0]!
      await startServerWithSchema({
        ...grantedPortalApp,
        auth: { ...grantedPortalApp.auth, scopeTables: ['engagements'] },
        tables: [
          {
            ...projects,
            name: 'engagements',
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'id',
                  operator: 'in' as const,
                  value: '$currentUser.assignments.engagements',
                },
              },
            },
          },
        ],
      })

      // THEN: Nadia still reads the refit, under the new name…
      await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
      const read = await request.get(`/api/tables/engagements/records/${refit}`)
      expect(read.status(), await read.text()).toBe(200)
      expect(await read.json()).toMatchObject({ fields: { name: 'Harbour refit' } })

      // AND: she lists the refit and nothing else, and the lighting still answers 404
      const listed = await request.get('/api/tables/engagements/records')
      expect(listed.status()).toBe(200)
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ fields: { name?: string } }>
      }
      expect(records.map((record) => record.fields.name)).toEqual(['Harbour refit'])
      expect((await request.get(`/api/tables/engagements/records/${lighting}`)).status()).toBe(404)

      // AND: the admin reads the same grant, now naming the new table
      await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
      const grant = await request.get(`/api/tables/user_access/records/${grantId}`)
      expect(grant.status()).toBe(200)
      expect(await grant.json()).toMatchObject({
        fields: { table_slug: 'engagements', record_ids: [refit], role: 'client' },
      })
    }
  )

  test(
    'APP-TABLES-USERACCESS-033: a change of a grant holding a name the route does not know, among its fields or beside them, is refused with 400 naming it and the grant keeps its records and its role',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: Nadia granted two projects as a client
      await startServerWithSchema(grantedPortalApp)
      await createAuthenticatedAdmin(PORTAL_ADMIN)
      // WHEN: a request holds a name the route does not know
      // THEN: it is refused and changes nothing (in a helper, which the regression walks too)
      await expectUnknownNameKeepsTheGrant(request, { signUp, signIn }, CLIENT_NADIA)
    }
  )

  eachDialect('a role held on one record', (dialect) => {
    test(
      'APP-TABLES-USERACCESS-034: on a scope table, the role of a grant rules the records it names: changing, deleting or restoring any other record she reads, one at a time, by batch, bulk or upsert, follows the role of her account',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        signUp,
        signIn,
      }) => {
        // GIVEN: a portal whose row rule opens a project assigned to her, or published
        await startServerWithSchema(publishedProjectsApp, { databaseEngine: dialect })

        // WHEN: a client of one project writes to it, then to the others she reads
        // THEN: her grant's role covers the first, and her own role the others
        await expectGrantRoleRulesItsRecordOnly({
          request,
          executeQuery,
          createAuthenticatedAdmin,
          signUp,
          signIn,
        })
      }
    )
  })

  // Seeds grants through the records API rather than raw SQL, so Drizzle handles
  // the PG `TEXT[]` vs SQLite JSON-TEXT `record_ids` split on the way in — this
  // workflow needs no dialect-aware seed helper, unlike its siblings.
  eachDialect('APP-TABLES-USERACCESS-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-USERACCESS-REGRESSION: full junction-table workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        signUp,
      }) => {
        test.setTimeout(120_000)

        // GIVEN: A multi-tenant configured app
        await startServerWithSchema(
          {
            name: 'access-regression-app',
            auth: scopedAuth,
            tables: [
              { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
              { name: 'projects', fields: [{ name: 'name', type: 'single-line-text' }] },
            ],
          } as never,
          { databaseEngine: dialect }
        )

        // The account the steps below grant: a real one, signed up before the
        // admin so the admin's session is the one the steps run under.
        const userId = await signUpGrantee(signUp, 'Sacha Morel')

        // Explicit credentials so the two authorization steps at the end can sign
        // BACK IN as this admin after the escalator has taken the session.
        const { user: granter } = await createAuthenticatedAdmin({
          email: ADMIN_EMAIL,
          password: ADMIN_PASSWORD,
          name: 'Regression Granter',
        })
        await executeQuery([
          "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
          "INSERT INTO projects (id, name) VALUES ('p1', 'Alpha')",
        ])

        await test.step('APP-TABLES-USERACCESS-001: insert grants with different scopes', async () => {
          const r1 = await request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: userId,
                table_slug: 'clients',
                record_ids: ['c1', 'c2'],
                role: 'customer-admin',
              },
            },
          })
          expect(r1.status()).toBe(201)
        })

        await test.step('APP-TABLES-USERACCESS-003: reject unknown table_slug', async () => {
          const bad = await request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: userId,
                table_slug: 'orgs',
                record_ids: ['x'],
                role: 'customer-admin',
              },
            },
          })
          expect(bad.status()).toBe(400)
        })

        await test.step('APP-TABLES-USERACCESS-004: reject unknown role', async () => {
          const bad = await request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: userId,
                table_slug: 'clients',
                record_ids: ['c1'],
                role: 'superadmin',
              },
            },
          })
          expect(bad.status()).toBe(400)
        })

        await test.step('APP-TABLES-USERACCESS-008: audit columns are populated', async () => {
          const list = await request.get(`/api/tables/user_access/records?user_id=${userId}`)
          const body = await list.json()
          expect(body.records[0]?.fields.created_by).toBe(granter.id)
        })

        await test.step('APP-TABLES-USERACCESS-002: multi-record record_ids grants only those records', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        await test.step('APP-TABLES-USERACCESS-005: reject empty record_ids array', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        await test.step('APP-TABLES-USERACCESS-006: a user can have multiple rows across scopes', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        await test.step('APP-TABLES-USERACCESS-007: user_access role independent of Better Auth global role', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        // LAST: the two authorization criteria below sign in as a NON-admin,
        // which replaces the admin session every step above depends on.
        // `user_access` decides who may see which rows of every scope table, so
        // writing to it is strictly more privileged than writing to any table it
        // governs.
        await test.step('APP-TABLES-USERACCESS-009: a non-admin cannot mint a grant — including one for itself', async () => {
          // The admin mint in USERACCESS-001 above is the positive control: it
          // proves the route is mounted, the app is multi-tenant-configured and
          // `clients` is a legal scope table, so a denial here is about the
          // CALLER and not about a broken endpoint.
          const { user: escalator } = await createAuthenticatedUser({
            email: 'escalator@example.com',
            password: 'EscalatorPass123!',
            name: 'Escalator',
          })

          const selfGrant = await request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: escalator.id,
                table_slug: 'clients',
                record_ids: ['c1'],
                role: 'customer-admin',
              },
            },
          })

          // S1: an authz denial is 404, never 403 -- anti-enumeration.
          expect(selfGrant.status()).toBe(404)

          // ...and nothing landed. The status line alone would be satisfied by a
          // handler that inserted the grant and THEN answered 404.
          //
          // Read back through the admin listing rather than the table: this
          // regression runs on BOTH dialects, and the sibling @spec's
          // `system.user_access` is a Postgres-schema-qualified name that does not
          // resolve on SQLite.
          await signIn({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD })
          const asAdmin = await request.get('/api/tables/user_access/records')
          expect(asAdmin.status()).toBe(200)
          const all = (await asAdmin.json()).records as ReadonlyArray<{
            fields: { user_id?: string }
          }>
          expect(all.some((r) => r.fields.user_id === escalator.id)).toBe(false)

          // Positive control on the READ channel itself: the same listing does
          // return the grants minted earlier, so the absence above is a real
          // absence and not an endpoint that answers nothing.
          expect(all.length).toBeGreaterThan(0)
        })

        await test.step('APP-TABLES-USERACCESS-010: a non-admin cannot enumerate the grant table', async () => {
          // The listing is the admin's alone. The admin listing in the previous step is the
          // positive control: there IS genuinely something here to leak.
          await signIn({ email: 'escalator@example.com', password: 'EscalatorPass123!' })
          const listing = await request.get('/api/tables/user_access/records')
          expect(listing.status()).toBe(404)
          const ownGrants = await request.get(
            `/api/tables/user_access/records?user_email=${encodeURIComponent('escalator@example.com')}`
          )
          expect(ownGrants.status()).toBe(404)
        })

        // A client portal whose scoped `projects` table carries generated text
        // ids and whose reads are decided by grants. Booted on a fresh database:
        // the steps below sign in as the portal's own admin and client.
        // ── Story: APP-TABLES-USERACCESS-REGRESSION-3 ──
        await test.step('APP-TABLES-USERACCESS-REGRESSION-3: a grant-scoped portal is managed by text ids and grant ids', async () => {
          await startServerWithSchema(grantedPortalApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await createAuthenticatedAdmin(PORTAL_ADMIN)
        })

        const portal =
          await test.step('APP-TABLES-USERACCESS-012: a scoped record is read by its generated text id', async () => {
            const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
            const lighting = await createProject(request, {
              name: 'Quayside lighting',
              stage: 'Quote',
            })
            const read = await request.get(`/api/tables/projects/records/${refit}`)
            expect(read.status()).toBe(200)
            expect(await read.json()).toMatchObject({
              id: refit,
              fields: { name: 'Harbour refit' },
            })
            return { refit, lighting }
          })

        await test.step('APP-TABLES-USERACCESS-013: a scoped record is updated and deleted by its generated text id', async () => {
          const extra = await createProject(request, { name: 'Slipway survey', stage: 'Quote' })
          const patched = await request.patch(`/api/tables/projects/records/${portal.refit}`, {
            data: { fields: { stage: 'Works' } },
          })
          expect(patched.status()).toBe(200)
          expect((await request.delete(`/api/tables/projects/records/${extra}`)).status()).toBe(204)
          expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])
        })

        await test.step('APP-TABLES-USERACCESS-014: a batch update names scoped records by their generated text ids', async () => {
          const batch = await request.patch('/api/tables/projects/records/batch', {
            data: {
              records: [
                { id: portal.refit, fields: { stage: 'Signed' } },
                { id: portal.lighting, fields: { stage: 'Signed' } },
              ],
            },
          })
          expect(batch.status()).toBe(200)
          expect(await batch.json()).toMatchObject({ updated: 2 })
        })

        await test.step('APP-TABLES-USERACCESS-015: a scoped record saves through its native update address', async () => {
          const saved = await request.post(`/api/tables/projects/records/${portal.refit}/update`, {
            form: { stage: 'Handover', _redirect: '/' },
            maxRedirects: 0,
          })
          expect(saved.status()).toBe(302)
          const read = await request.get(`/api/tables/projects/records/${portal.refit}`)
          expect(await read.json()).toMatchObject({ fields: { stage: 'Handover' } })
        })

        const grants =
          await test.step('APP-TABLES-USERACCESS-016: an admin reads one grant by its id', async () => {
            const { user: nadia } = await signUp(CLIENT_NADIA)
            await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
            const refitGrant = await mintGrant(request, {
              user_id: nadia.id,
              table_slug: 'projects',
              record_ids: [portal.refit],
              role: 'client',
            })
            const lightingGrant = await mintGrant(request, {
              user_id: nadia.id,
              table_slug: 'projects',
              record_ids: [portal.lighting],
              role: 'reviewer',
            })
            const read = await request.get(`/api/tables/user_access/records/${refitGrant}`)
            expect(read.status()).toBe(200)
            expect(await read.json()).toMatchObject({
              id: refitGrant,
              fields: { user_id: nadia.id, record_ids: [portal.refit], role: 'client' },
            })
            return { nadia, refitGrant, lightingGrant }
          })

        await test.step('APP-TABLES-USERACCESS-020: an admin lists the grants over one record', async () => {
          const listed = await request.get(
            `/api/tables/user_access/records?table_slug=projects&record_id=${portal.refit}`
          )
          expect(listed.status()).toBe(200)
          const { records } = (await listed.json()) as { records: ReadonlyArray<{ id: string }> }
          expect(records.map((record) => record.id)).toEqual([grants.refitGrant])
        })

        await test.step('APP-TABLES-USERACCESS-021: an admin lists one account’s grants by its email address', async () => {
          const listed = await request.get(
            `/api/tables/user_access/records?user_email=${encodeURIComponent(CLIENT_NADIA.email.toUpperCase())}`
          )
          expect(listed.status()).toBe(200)
          const { records } = (await listed.json()) as { records: ReadonlyArray<{ id: string }> }
          expect(records.map((record) => record.id)).toEqual([
            grants.refitGrant,
            grants.lightingGrant,
          ])
          const unknown = await request.get(
            `/api/tables/user_access/records?user_email=${encodeURIComponent('nobody@quaysidegroup.example')}`
          )
          expect(await unknown.json()).toEqual({ records: [] })
        })

        await test.step('APP-TABLES-USERACCESS-022: each listed grant names its account and its records', async () => {
          const listed = await request.get(
            `/api/tables/user_access/records?table_slug=projects&record_id=${portal.lighting}`
          )
          const { records } = decodeOrThrow(userAccessListResponseSchema)(await listed.json())
          expect(records.map((record) => record.fields)).toEqual([
            expect.objectContaining({
              user_email: CLIENT_NADIA.email,
              user_name: CLIENT_NADIA.name,
              record_labels: ['Quayside lighting'],
            }),
          ])
        })

        await test.step('APP-TABLES-USERACCESS-017: an admin changes the records a grant names', async () => {
          const refused = await request.patch(
            `/api/tables/user_access/records/${grants.lightingGrant}`,
            { data: { fields: { role: 'superadmin' } } }
          )
          expect(refused.status()).toBe(400)
          const moved = await request.patch(
            `/api/tables/user_access/records/${grants.lightingGrant}`,
            { data: { fields: { record_ids: [portal.lighting, portal.refit] } } }
          )
          expect(moved.status()).toBe(200)
          expect(await moved.json()).toMatchObject({
            fields: { record_ids: [portal.lighting, portal.refit] },
          })
        })

        await test.step('APP-TABLES-USERACCESS-019: a non-admin can neither read, change nor revoke a grant', async () => {
          await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
          expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])
          const url = `/api/tables/user_access/records/${grants.refitGrant}`
          expect((await request.get(url)).status()).toBe(404)
          expect(
            (
              await request.patch(url, { data: { fields: { record_ids: [portal.lighting] } } })
            ).status()
          ).toBe(404)
          expect((await request.delete(url)).status()).toBe(404)
        })

        await test.step('APP-TABLES-USERACCESS-018: an admin revokes a grant, and the account loses what it named', async () => {
          await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
          const revoked = await request.delete(
            `/api/tables/user_access/records/${grants.lightingGrant}`
          )
          expect(revoked.status()).toBe(204)
          expect(
            (await request.get(`/api/tables/user_access/records/${grants.lightingGrant}`)).status()
          ).toBe(404)
          // The refit grant still stands, so Nadia keeps the refit and loses the
          // lighting project the revoked grant alone gave her
          await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
          expect(await projectNamesListed(request)).toEqual(['Harbour refit'])
        })

        await test.step('APP-TABLES-USERACCESS-033: a change holding a name the route does not know leaves the grant as it was', async () => {
          await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
          await expectUnknownNameKeepsTheGrant(
            request,
            { signUp, signIn },
            {
              email: 'yann.leroux@harbour-co.example',
              password: 'Quayside-Yann-24',
              name: 'Yann Leroux',
            }
          )
        })

        await test.step('APP-TABLES-USERACCESS-026: a grant for an id no account holds is refused, naming user_id', async () => {
          await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
          const minted = await request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: 'no-such-account-7f3a',
                table_slug: 'projects',
                record_ids: [portal.refit],
                role: 'client',
              },
            },
          })
          expect(minted.status()).toBe(400)
          expect(await minted.json()).toMatchObject({ code: 'VALIDATION_ERROR', field: 'user_id' })
        })

        await test.step('APP-TABLES-USERACCESS-027: a record id naming no record is refused on a mint and on a change', async () => {
          const missing = '0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f'
          const minted = await request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: grants.nadia.id,
                table_slug: 'projects',
                record_ids: [portal.lighting, missing],
                role: 'client',
              },
            },
          })
          expect(minted.status()).toBe(400)
          const body = (await minted.json()) as Record<string, unknown>
          expect(body).toMatchObject({ code: 'VALIDATION_ERROR', field: 'record_ids' })
          expect(String(body.message)).toContain(missing)
          const changed = await request.patch(
            `/api/tables/user_access/records/${grants.refitGrant}`,
            { data: { fields: { record_ids: [portal.refit, missing] } } }
          )
          expect(changed.status()).toBe(400)
          const kept = await request.get(`/api/tables/user_access/records/${grants.refitGrant}`)
          expect(await kept.json()).toMatchObject({ fields: { record_ids: [portal.refit] } })
        })

        await test.step('APP-TABLES-USERACCESS-028: a second mint for the same account, table and role joins the grant', async () => {
          const asClient = {
            data: {
              fields: {
                user_id: grants.nadia.id,
                table_slug: 'projects',
                record_ids: [portal.lighting, portal.refit],
                role: 'client',
              },
            },
          }
          const url = '/api/tables/user_access/records'
          for (const attempt of [
            await request.post(url, asClient),
            await request.post(url, asClient),
          ]) {
            expect(attempt.status()).toBe(200)
            expect(await attempt.json()).toMatchObject({
              id: grants.refitGrant,
              fields: { record_ids: [portal.refit, portal.lighting] },
            })
          }
        })

        await test.step('APP-TABLES-USERACCESS-029: a role change onto a held role folds the grant into the one held under it', async () => {
          const reviewerGrant = await mintGrant(request, {
            user_id: grants.nadia.id,
            table_slug: 'projects',
            record_ids: [portal.refit],
            role: 'reviewer',
          })
          const merged = await request.patch(`/api/tables/user_access/records/${reviewerGrant}`, {
            data: { fields: { role: 'client' } },
          })
          expect(merged.status()).toBe(200)
          expect(await merged.json()).toMatchObject({
            id: grants.refitGrant,
            fields: { record_ids: [portal.refit, portal.lighting], role: 'client' },
          })
          expect(
            (await request.get(`/api/tables/user_access/records/${reviewerGrant}`)).status()
          ).toBe(404)
          const listed = await request.get(
            `/api/tables/user_access/records?user_id=${grants.nadia.id}`
          )
          const { records } = (await listed.json()) as { records: ReadonlyArray<{ id: string }> }
          expect(records.map((record) => record.id)).toEqual([grants.refitGrant])
        })

        await test.step('APP-TABLES-USERACCESS-030: a trashed record is refused on a mint and a change, and a grant over a record trashed later is kept', async () => {
          const binned = await createProject(request, { name: 'Dry dock', stage: 'Quote' })
          expect((await request.delete(`/api/tables/projects/records/${binned}`)).ok()).toBe(true)
          const minted = await request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: grants.nadia.id,
                table_slug: 'projects',
                record_ids: [binned],
                role: 'reviewer',
              },
            },
          })
          expect(minted.status()).toBe(400)
          const body = (await minted.json()) as Record<string, unknown>
          expect(body).toMatchObject({ code: 'VALIDATION_ERROR', field: 'record_ids' })
          expect(String(body.message)).toContain(binned)
          const changed = await request.patch(
            `/api/tables/user_access/records/${grants.refitGrant}`,
            { data: { fields: { record_ids: [portal.refit, binned] } } }
          )
          expect(changed.status()).toBe(400)
          expect(
            (await request.delete(`/api/tables/projects/records/${portal.lighting}`)).ok()
          ).toBe(true)
          const kept = await request.get(`/api/tables/user_access/records/${grants.refitGrant}`)
          expect(await kept.json()).toMatchObject({
            fields: { record_ids: [portal.refit, portal.lighting] },
          })
          const restored = await request.post(
            `/api/tables/projects/records/${portal.lighting}/restore`
          )
          expect(restored.status()).toBe(200)
          await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
          expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])
        })

        await test.step('APP-TABLES-USERACCESS-032: on a fresh portal, a grant follows its scope table renamed under its id', async () => {
          await startServerWithSchema(grantedPortalApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await createAuthenticatedAdmin(PORTAL_ADMIN)
          const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
          const lighting = await createProject(request, {
            name: 'Quayside lighting',
            stage: 'Quote',
          })
          const { user: nadia } = await signUp(CLIENT_NADIA)
          await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
          const grantId = await mintGrant(request, {
            user_id: nadia.id,
            table_slug: 'projects',
            record_ids: [refit],
            role: 'client',
          })
          const projects = grantedPortalApp.tables[0]!
          await startServerWithSchema(
            {
              ...grantedPortalApp,
              auth: { ...grantedPortalApp.auth, scopeTables: ['engagements'] },
              tables: [
                {
                  ...projects,
                  name: 'engagements',
                  rowLevelPermissions: {
                    read: {
                      when: {
                        field: 'id',
                        operator: 'in' as const,
                        value: '$currentUser.assignments.engagements',
                      },
                    },
                  },
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
          const read = await request.get(`/api/tables/engagements/records/${refit}`)
          expect(read.status(), await read.text()).toBe(200)
          expect(await read.json()).toMatchObject({ fields: { name: 'Harbour refit' } })
          const listed = await request.get('/api/tables/engagements/records')
          expect(listed.status()).toBe(200)
          const { records } = (await listed.json()) as {
            records: ReadonlyArray<{ fields: { name?: string } }>
          }
          expect(records.map((record) => record.fields.name)).toEqual(['Harbour refit'])
          expect((await request.get(`/api/tables/engagements/records/${lighting}`)).status()).toBe(
            404
          )
          await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
          const grant = await request.get(`/api/tables/user_access/records/${grantId}`)
          expect(grant.status()).toBe(200)
          expect(await grant.json()).toMatchObject({
            fields: { table_slug: 'engagements', record_ids: [refit], role: 'client' },
          })
        })

        await test.step('APP-TABLES-USERACCESS-023: on an app with no scope tables, an admin’s listing is empty and a non-admin’s is 404', async () => {
          await startServerWithSchema(
            {
              name: 'unscoped-app',
              auth: {
                strategies: [{ type: 'emailAndPassword' as const }],
                roles: [{ name: 'client' }],
              },
              tables: [
                {
                  id: 1,
                  name: 'projects',
                  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
                },
              ],
            },
            { databaseEngine: dialect, freshDatabase: true }
          )
          await createAuthenticatedAdmin(PORTAL_ADMIN)
          const listed = await request.get('/api/tables/user_access/records')
          expect(listed.status()).toBe(200)
          expect(await listed.json()).toEqual({ records: [] })
          await createAuthenticatedUser({
            email: 'unscoped-snooper@example.com',
            password: 'SnooperPass123!',
            name: 'Snooper',
          })
          expect((await request.get('/api/tables/user_access/records')).status()).toBe(404)
        })

        await test.step('APP-TABLES-USERACCESS-024: a write-only first text field never labels a granted record', async () => {
          await startServerWithSchema(
            {
              name: 'quayside-lockers',
              auth: {
                strategies: [{ type: 'emailAndPassword' as const }],
                roles: [{ name: 'client' }],
                scopeTables: ['lockers'],
              },
              tables: [
                {
                  id: 1,
                  name: 'lockers',
                  fields: [
                    {
                      id: 1,
                      name: 'door_code',
                      type: 'single-line-text' as const,
                      writeOnly: true,
                    },
                    { id: 2, name: 'name', type: 'single-line-text' as const },
                  ],
                  permissions: { read: ['admin'], create: ['admin'] },
                },
              ],
            },
            { databaseEngine: dialect, freshDatabase: true }
          )
          await createAuthenticatedAdmin(PORTAL_ADMIN)
          const created = await request.post('/api/tables/lockers/records', {
            data: { fields: { door_code: '4471-0098', name: 'Pier 3 locker' } },
          })
          const locker = ((await created.json()) as { id: string }).id
          const { user: holder } = await signUp(CLIENT_TOMAS)
          await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
          await mintGrant(request, {
            user_id: holder.id,
            table_slug: 'lockers',
            record_ids: [locker],
            role: 'client',
          })
          const listed = await request.get('/api/tables/user_access/records?table_slug=lockers')
          const wire = await listed.text()
          expect(wire).toContain('Pier 3 locker')
          expect(wire).not.toContain('4471-0098')
        })

        await test.step('APP-TABLES-USERACCESS-031: on a table with no field rules, a reader admitted only through a grant lists exactly the granted records', async () => {
          await startServerWithSchema(
            {
              ...scopedProjectsApp,
              tables: [
                {
                  ...scopedProjectsApp.tables[0]!,
                  permissions: { read: ['admin', 'client'], create: ['admin'], update: ['admin'] },
                  rowLevelPermissions: {
                    read: { when: { field: 'stage', operator: 'neq' as const, value: 'Archived' } },
                  },
                },
              ],
            },
            { databaseEngine: dialect, freshDatabase: true }
          )
          await createAuthenticatedAdmin(PORTAL_ADMIN)
          const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
          const lighting = await createProject(request, {
            name: 'Quayside lighting',
            stage: 'Quote',
          })
          const resurfacing = await createProject(request, {
            name: 'Dock 4 resurfacing',
            stage: 'Build',
          })
          await createProject(request, { name: 'Old ferry ramp', stage: 'Archived' })
          const { user: nadia } = await signUp(CLIENT_NADIA)
          await signIn({ email: PORTAL_ADMIN.email, password: PORTAL_ADMIN.password })
          await mintGrant(request, {
            user_id: nadia.id,
            table_slug: 'projects',
            record_ids: [refit, lighting],
            role: 'client',
          })
          expect(await projectNamesListed(request)).toHaveLength(4)
          await signIn({ email: CLIENT_NADIA.email, password: CLIENT_NADIA.password })
          expect(await projectNamesListed(request)).toEqual(['Harbour refit', 'Quayside lighting'])
          expect((await request.get(`/api/tables/projects/records/${resurfacing}`)).status()).toBe(
            404
          )
          expect((await request.get(`/api/tables/projects/records/${refit}`)).status()).toBe(200)
        })

        await test.step('APP-TABLES-USERACCESS-034: the role of a grant rules the records it names, and the role of her account every other one', async () => {
          await startServerWithSchema(publishedProjectsApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await expectGrantRoleRulesItsRecordOnly({
            request,
            executeQuery,
            createAuthenticatedAdmin,
            signUp,
            signIn,
          })
        })

        // ── Story: APP-TABLES-USERACCESS-REGRESSION-2 ──
        if (dialect === 'postgres') {
          const { admin } =
            await test.step('APP-TABLES-USERACCESS-REGRESSION-2: a refused grant answers without echoing the database', async () => {
              await startServerWithSchema(
                {
                  name: 'access-app',
                  auth: scopedAuth,
                  tables: [
                    { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
                  ],
                } as never,
                { freshDatabase: true }
              )
              const { user: admin } = await createAuthenticatedAdmin()
              return { admin }
            })

          await test.step('APP-TABLES-USERACCESS-011: a value the database refuses answers the sanitized error of a refused value, carrying no database text', async () => {
            const minted = await request.post('/api/tables/user_access/records', {
              data: {
                fields: {
                  user_id: admin.id,
                  table_slug: 'clients',
                  record_ids: ['c1\u0000'],
                  role: 'customer-admin',
                },
              },
            })
            const listed = await request.get('/api/tables/user_access/records?user_id=u%00')
            for (const response of [minted, listed]) {
              expect(response.status()).toBe(400)
              expect(await response.json()).toMatchObject({
                success: false,
                code: 'VALIDATION_ERROR',
              })
              const wire = await response.text()
              expect(wire).not.toMatch(
                /byte sequence|UTF8|0x00|user_access|insert into|select|params/i
              )
              expect(wire).not.toContain(admin.id)
            }
          })
        }

        // ── Story: APP-TABLES-USERACCESS-REGRESSION-4
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-USERACCESS-025: a many-to-many relationship to a scope table starts and links by text ids', async () => {
            await startServerWithSchema(
              {
                ...scopedProjectsApp,
                tables: [
                  {
                    ...scopedProjectsApp.tables[0]!,
                    permissions: { read: ['admin'], create: ['admin'] },
                  },
                  {
                    id: 2,
                    name: 'tasks',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text' as const },
                      {
                        id: 2,
                        name: 'projects',
                        type: 'relationship' as const,
                        relatedTable: 'projects',
                        relationType: 'many-to-many' as const,
                      },
                    ],
                    permissions: { read: ['admin'], create: ['admin'] },
                  },
                ],
              },
              { databaseEngine: 'postgres', freshDatabase: true }
            )
            await createAuthenticatedAdmin(PORTAL_ADMIN)
            const refit = await createProject(request, { name: 'Harbour refit', stage: 'Survey' })
            const lighting = await createProject(request, {
              name: 'Quayside lighting',
              stage: 'Quote',
            })
            const created = await request.post('/api/tables/tasks/records', {
              data: {
                fields: { title: 'Book the crane for both sites', projects: [refit, lighting] },
              },
            })
            expect(created.status()).toBe(201)
          })
        }
      }
    )
  })
})
