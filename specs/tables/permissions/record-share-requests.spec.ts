/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { recordShareListResponseSchema } from '@/domain/models/api/tables/shares'
import { expect, test } from '@/specs/fixtures'
import { userAccessInsert } from '@/specs/fixtures/user-access-seed'
import { DB_ENGINES } from '@/specs/helpers/db-engines'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Record Share Requests
 *
 * User Story: US-TABLES-PERMISSIONS-RECORD-SHARE-REQUESTS
 *
 * An events agency shares one budget line with one person of another team. What
 * a share gives is `record-sharing.spec.ts`; this file holds what the request
 * that makes one may say.
 */

/** The agency's budgets: a member writes and shares them, a viewer reads none by her role. */
const BUDGETS_APP = {
  name: 'atelier-budgets',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'budgets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        share: ['admin', 'member'],
      },
    },
  ],
}

const HUGO = { email: 'hugo.lambert@atelier-nord.example', password: 'HugoLambert123!' }
const INES = { email: 'ines.moreau@atelier-nord.example', password: 'InesMoreau123!' }

const inDays = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString()

/** Boot the agency, with Inès a viewer; leave Hugo signed in and answer the shares of his line. */
const sharesOfHugosLine = async ({
  startServerWithSchema,
  createAuthenticatedViewer,
  createAuthenticatedMember,
  request,
}: Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedViewer' | 'createAuthenticatedMember'
> & { readonly request: APIRequestContext }): Promise<string> => {
  await startServerWithSchema(BUDGETS_APP)
  await createAuthenticatedViewer(INES)
  await createAuthenticatedMember(HUGO)
  const created = await request.post('/api/tables/budgets/records', {
    data: { fields: { title: 'Spring fair 2027', amount: 4800 } },
  })
  expect(created.status(), await created.text()).toBe(201)
  const { id } = (await created.json()) as { readonly id: string | number }
  return `/api/tables/budgets/records/${String(id)}/shares`
}

/** The live shares at `address`. */
const sharesAt = async (request: APIRequestContext, address: string) => {
  const listed = await request.get(address)
  expect(listed.status(), await listed.text()).toBe(200)
  return decodeOrThrow(recordShareListResponseSchema)(await listed.json()).shares
}

/** Share with Inès at view level, with `more` beside, telling her nothing by mail. */
const shareWithInes = (
  request: APIRequestContext,
  address: string,
  more: Readonly<Record<string, unknown>>
) => request.post(address, { data: { email: INES.email, level: 'view', notify: false, ...more } })

/** Each name a share request does not know is refused with 400, and the answer says which. */
const expectUnknownNamesRefused = async (
  request: APIRequestContext,
  address: string
): Promise<void> => {
  const refused = {
    'a misspelt end date': ['expireAt', { expireAt: inDays(7) }],
    'an end date in another spelling': ['expires_at', { expires_at: inDays(7) }],
    'a limit a share has not': ['fields', { fields: ['title'], expiresAt: inDays(7) }],
  } as const
  for (const [why, [name, more]] of Object.entries(refused)) {
    const response = await shareWithInes(request, address, more)
    const text = await response.text()
    expect(response.status(), `${why}: ${text}`).toBe(400)
    expect(JSON.parse(text), why).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(text, why).toContain(name)
  }
}

/** -050: a request the server cannot read whole shares nothing. */
const expectUnknownNameSharesNothing = async (
  request: APIRequestContext,
  address: string
): Promise<void> => {
  // WHEN: he shares the line, its end or its reach under a name the route does not know
  // THEN: he is told which name, with 400, and nothing is shared
  await expectUnknownNamesRefused(request, address)
  expect(await sharesAt(request, address)).toEqual([])

  // WHEN: he writes every name the route has
  const until = inDays(7)
  const made = await shareWithInes(request, address, { expiresAt: until, page: '/budgets' })

  // THEN: the line is shared, until that day
  expect(made.status(), await made.text()).toBe(201)
  const [share, ...others] = await sharesAt(request, address)
  expect(others).toEqual([])
  expect(share?.level).toBe('view')
  expect(Date.parse(String(share?.expiresAt))).toBe(Date.parse(until))
}

/** -051: a refused request leaves the share its recipient holds as it was. */
const expectRefusalKeepsTheShare = async (
  request: APIRequestContext,
  address: string
): Promise<void> => {
  const before = await sharesAt(request, address)
  expect(before).toHaveLength(1)

  // WHEN: he shares it with her again, with a name the route does not know
  // THEN: he is told which name, with 400
  await expectUnknownNamesRefused(request, address)
  const raised = await shareWithInes(request, address, { level: 'edit', expireAt: inDays(30) })
  expect(raised.status(), await raised.text()).toBe(400)

  // AND: her share has the level and the end date it had
  expect(await sharesAt(request, address)).toEqual(before)
}

/**
 * A social service: its case files are read by every member and changed by a
 * caseworker or by the intake group. Being the caseworker of one client is an
 * assignment on `clients`; the case files declare no row rule for it to pick.
 */
const CASE_FILES_APP = {
  name: 'maison-des-familles',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'caseworker', description: 'Follows families', level: 30 }],
    groups: [{ name: 'intake', description: 'Opens the case files' }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'caseworker'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'case_files',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'next_step', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'caseworker'],
        create: ['admin'],
        update: ['admin', 'caseworker', 'group:intake'],
        share: ['admin', 'member', 'caseworker'],
      },
    },
  ],
}

const ODILE = { email: 'odile.perrin@maison-familles.example', password: 'OdilePerrin123!' }
const CLARA = { email: 'clara.nunes@maison-familles.example', password: 'ClaraNunes123!' }
const RAPHAEL = { email: 'raphael.costa@maison-familles.example', password: 'RaphaelCosta123!' }

/** The address of one case file. */
const fileAt = (id: string) => `/api/tables/case_files/records/${id}`

/** Create one record of `table` as the signed-in person and return its id. */
const createRow = async (
  request: APIRequestContext,
  table: string,
  fields: Readonly<Record<string, string>>
): Promise<string> => {
  const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/** The id of the group `name`, as the signed-in admin reads it. */
const groupId = async (request: APIRequestContext, name: string): Promise<string> => {
  const listed = await request.get('/api/auth/organization/list-teams')
  const { teams } = (await listed.json()) as { teams: ReadonlyArray<{ id: string; name: string }> }
  const id = teams.find((team) => team.name === name)?.id
  expect(id, `group ${name}`).toBeDefined()
  return String(id)
}

const changeFile = (request: APIRequestContext, id: string) =>
  request.patch(fileAt(id), { data: { fields: { next_step: 'Call on Monday' } } })

type HeldLevelFixtures = Pick<
  ServerFixtures,
  | 'executeQuery'
  | 'startServerWithSchema'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'adminSetRole'
> & { readonly request: APIRequestContext }

/** -052: each person shares a case file at the level she holds on it, and no higher. */
const expectSharesAtTheLevelHeld = async (
  {
    request,
    executeQuery,
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
    signIn,
    adminSetRole,
  }: HeldLevelFixtures,
  engine: (typeof DB_ENGINES)[number]
): Promise<void> => {
  // GIVEN: three case files of the Lopez family. Clara's account is a
  // caseworker; Raphaël is a member in the intake group; Hugo is a member
  // and the caseworker of the Lopez family alone; Inès is a member
  await startServerWithSchema(CASE_FILES_APP, {
    databaseEngine: engine,
    freshDatabase: true,
    mode: 'spawn',
  })
  const { user: hugo } = await createAuthenticatedMember(HUGO)
  const { user: clara } = await createAuthenticatedMember(CLARA)
  const { user: raphael } = await createAuthenticatedMember(RAPHAEL)
  await createAuthenticatedMember(INES)
  await createAuthenticatedAdmin(ODILE)
  await adminSetRole(clara.id, 'caseworker')
  const added = await request.post('/api/auth/organization/add-team-member', {
    data: { teamId: await groupId(request, 'intake'), userId: raphael.id },
  })
  expect(added.status(), await added.text()).toBe(200)
  const client = await createRow(request, 'clients', { name: 'Lopez family' })
  const claraFile = await createRow(request, 'case_files', { title: 'Lopez, schooling' })
  const raphaelFile = await createRow(request, 'case_files', { title: 'Lopez, transport' })
  const hugoFile = await createRow(request, 'case_files', { title: 'Lopez, housing' })
  await executeQuery([
    userAccessInsert(engine, {
      userId: hugo.id,
      tableSlug: 'clients',
      recordIds: [client],
      role: 'caseworker',
    }),
  ])

  // WHEN: Clara, then Raphaël, change a case file and share it at edit level
  // THEN: both are taken
  for (const [person, file] of [
    [CLARA, claraFile],
    [RAPHAEL, raphaelFile],
  ] as const) {
    await signIn(person)
    expect((await changeFile(request, file)).status(), person.email).toBe(200)
    const shared = await shareWithInes(request, `${fileAt(file)}/shares`, { level: 'edit' })
    expect(shared.status(), `${person.email}: ${await shared.text()}`).toBe(201)
  }

  // WHEN: Hugo, who reads his file and may not change it, shares it at edit level
  await signIn(HUGO)
  expect((await request.get(fileAt(hugoFile))).status()).toBe(200)
  expect((await changeFile(request, hugoFile)).status()).toBe(404)
  const refused = await shareWithInes(request, `${fileAt(hugoFile)}/shares`, {
    level: 'edit',
  })

  // THEN: he is refused as above what he holds, and shares it at view level
  expect(refused.status(), await refused.text()).toBe(400)
  expect(await refused.json()).toMatchObject({ error: 'share_level_too_high' })
  const viewed = await shareWithInes(request, `${fileAt(hugoFile)}/shares`, {})
  expect(viewed.status(), await viewed.text()).toBe(201)

  // AND: Inès changes the two files shared at edit level, and only reads Hugo's
  await signIn(INES)
  expect((await changeFile(request, claraFile)).status()).toBe(200)
  expect((await changeFile(request, raphaelFile)).status()).toBe(200)
  expect((await request.get(fileAt(hugoFile))).status()).toBe(200)
  expect((await changeFile(request, hugoFile)).status()).toBe(404)
}

test.describe('US-TABLES-PERMISSIONS-RECORD-SHARE-REQUESTS: Have a share request read whole, or refused', () => {
  test(
    'APP-TABLES-SHARE-050: a share asked for with a name the route does not know is refused with 400 naming it and nothing is shared, while the names it has are all taken',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Hugo signed in, with a budget line he may share with Inès
      const address = await sharesOfHugosLine({
        startServerWithSchema,
        createAuthenticatedViewer,
        createAuthenticatedMember,
        request,
      })
      // WHEN: he shares it under wrong names, then under the right ones (in the helper)
      // THEN: 400 naming each and no share, then one share with its end date
      await expectUnknownNameSharesNothing(request, address)
    }
  )

  test(
    'APP-TABLES-SHARE-051: sharing again with a name the route does not know is refused with 400, and the share the person holds keeps its level and its end date',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Hugo signed in, his budget line shared with Inès until next week
      const address = await sharesOfHugosLine({
        startServerWithSchema,
        createAuthenticatedViewer,
        createAuthenticatedMember,
        request,
      })
      const made = await shareWithInes(request, address, { expiresAt: inDays(7) })
      expect(made.status(), await made.text()).toBe(201)
      // WHEN: he shares it with her again under wrong names (in the helper)
      // THEN: 400 each time, and her share is what it was
      await expectRefusalKeepsTheShare(request, address)
    }
  )

  for (const engine of DB_ENGINES) {
    test(
      `APP-TABLES-SHARE-052: on a table without row rules a person shares at the level her account's own role or a group gives her, and a role she holds on one record of another table raises none (${engine})`,
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        executeQuery,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        adminSetRole,
      }) => {
        // GIVEN: case files a caseworker or the intake group changes, and the caseworker of one family
        // WHEN: each shares a case file at edit level
        // THEN: the first two may, the third is refused and shares it at view level (in the helper)
        await expectSharesAtTheLevelHeld(
          {
            request,
            executeQuery,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
            adminSetRole,
          },
          engine
        )
      }
    )
  }

  test(
    'APP-TABLES-SHARE-REQUESTS-REGRESSION: a person shares a record by the names the route has, and a request holding any other changes nothing',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      signIn,
      adminSetRole,
    }) => {
      const address = await test.step('Setup: Hugo has a budget line he may share', () =>
        sharesOfHugosLine({
          startServerWithSchema,
          createAuthenticatedViewer,
          createAuthenticatedMember,
          request,
        }))

      await test.step('APP-TABLES-SHARE-050: a name the route does not know shares nothing', async () => {
        await expectUnknownNameSharesNothing(request, address)
      })

      await test.step('APP-TABLES-SHARE-051: sharing again with one leaves the share as it was', async () => {
        await expectRefusalKeepsTheShare(request, address)
      })

      // The second and last boot: the case files.
      await test.step('APP-TABLES-SHARE-052: a person shares at the level her account or a group gives her', async () => {
        await expectSharesAtTheLevelHeld(
          {
            request,
            executeQuery,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
            adminSetRole,
          },
          'sqlite'
        )
      })
    }
  )
})
