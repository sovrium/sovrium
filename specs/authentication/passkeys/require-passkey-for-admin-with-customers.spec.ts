/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { activeDialect } from '@/specs/fixtures/default-database'
import {
  PASSKEY_SERVER_ENV,
  passkeyPages,
  registerPasskeyFromAccountPage,
  signInWithPasskey,
} from '@/specs/fixtures/passkeys'
import { addVirtualAuthenticator, type VirtualAuthenticator } from '@/specs/fixtures/webauthn'
import { lit, sqlFor } from '@/specs/helpers/account-erasure'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the admin passkey requirement in an app that serves customer
 * organisations
 *
 * Source story: docs/user-stories/as-developer/authentication/passkeys.md (US-AUTH-PASSKEYS-004)
 * Schema: src/domain/models/app/auth/passkeys.ts (`auth.passkeys.requireForAdmin`)
 *
 * The doors of the admin plane itself are held in `require-passkey-for-admin.spec.ts`.
 */

const OPERATOR = {
  email: 'adele.robert@acme.example',
  password: 'Mimosa-Rive-63!',
  name: 'Adèle Robert',
} as const

/**
 * The same back office serving separate customers. Only staff open an
 * organisation there, the default of `auth.organizations`.
 */
const customersApp = {
  name: 'acme-customer-portal',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    passkeys: { requireForAdmin: true },
    organizations: {},
  },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
  ],
  pages: passkeyPages,
} as const

/**
 * The portal where any signed-in person opens an organisation, each described by
 * a record: its city is the owner's to give, its payment terms are staff's.
 */
const describedApp = {
  ...customersApp,
  auth: { ...customersApp.auth, organizations: { creation: 'members', table: 'customers' } },
  tables: [
    {
      id: 2,
      name: 'customers',
      fields: [
        { id: 1, name: 'city', type: 'single-line-text' },
        { id: 2, name: 'payment_terms', type: 'single-line-text' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [{ field: 'payment_terms', read: 'authenticated', write: ['admin'] }],
      },
    },
  ],
} as const

/** The portal where a person opens her first organisation once her address is verified. */
const signUpApp = {
  ...customersApp,
  auth: { ...customersApp.auth, organizations: { creation: 'sign-up' } },
} as const

/** Status of both admin-plane doors for the page's session. */
const adminPlaneStatuses = async (page: Page): Promise<readonly number[]> => {
  const api = await page.request.get('/api/auth/admin/list-users')
  const console = await page.request.get('/_admin')
  return [api.status(), console.status()]
}

/** A colleague of the operator, a plain member, for the doors that act on an account. */
const MEMBER = {
  email: 'yanis.morel@acme.example',
  password: 'Tilleul-Gare-29!',
  name: 'Yanis Morel',
} as const

/**
 * The operator signed in with her password, holding a registered passkey she
 * has not used to sign in: the state in which every admin door must answer 404.
 */
const passwordOperatorWithPasskey = async (
  page: Page,
  signIn: (input: { email: string; password: string }) => Promise<unknown>
): Promise<VirtualAuthenticator> => {
  await signIn({ email: OPERATOR.email, password: OPERATOR.password })
  const device = await addVirtualAuthenticator(page)
  await registerPasskeyFromAccountPage(page)
  expect(await adminPlaneStatuses(page)).toEqual([404, 404])
  return device
}

/** The same operator, signed in again with her passkey: every admin door opens. */
const passkeyOperator = async (page: Page): Promise<void> => {
  await page.context().clearCookies()
  await signInWithPasskey(page)
  expect(await adminPlaneStatuses(page)).toEqual([200, 200])
}

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>

/** Ask for an organisation, for the page's session or for the account at `owner`. */
const openOrganization = (page: Page, data: { readonly name: string; readonly owner?: string }) =>
  page.request.post('/api/organizations', { data })

/** The id of the organisation an opening answered. */
const openedId = async (page: Page, data: { readonly name: string; readonly owner?: string }) => {
  const opened = await openOrganization(page, data)
  expect(opened.status(), await opened.text()).toBe(201)
  return ((await opened.json()) as { readonly organization: { readonly id: string } }).organization
    .id
}

/** How many organisations carry a name, read from the database. */
const countNamed = async (executeQuery: Query, name: string): Promise<number> =>
  (
    await executeQuery(
      `SELECT id FROM ${sqlFor(activeDialect()).auth('organization')} WHERE name = ${lit(name)}`
    )
  ).rows.length

/** -010: an organisation for somebody else is opened from her passkey session alone. */
const expectOpensForAnotherWithPasskey = async (page: Page, executeQuery: Query): Promise<void> => {
  const garden = { name: 'Jardins Morel', owner: MEMBER.email }

  // WHEN: her password session opens an organisation whose owner is Yanis
  const held = await openOrganization(page, garden)

  // THEN: it is answered 404 and nothing is opened
  expect(held.status()).toBe(404)
  expect(await countNamed(executeQuery, garden.name)).toBe(0)

  // WHEN (control): she signs in with her passkey and asks the same
  await passkeyOperator(page)
  const id = await openedId(page, garden)

  // THEN: it is open, and Yanis owns it
  const s = sqlFor(activeDialect())
  const owners = await executeQuery(
    `SELECT u.email, m.role FROM ${s.auth('member')} m JOIN ${s.auth('user')} u ON u.id = m.user_id
     WHERE m.organization_id = ${lit(id)}`
  )
  expect(owners.rows).toEqual([{ email: MEMBER.email, role: 'owner' }])
}

/** Whether the page's session is told it may open an organisation. */
const mayOpen = async (page: Page): Promise<boolean> => {
  const mine = await page.request.get('/api/organizations')
  expect(mine.status()).toBe(200)
  return ((await mine.json()) as { readonly canCreate: boolean }).canCreate
}

/** -011: where only staff open one, she opens her own from her passkey session alone. */
const expectOpensHersWithPasskey = async (page: Page, executeQuery: Query): Promise<void> => {
  // WHEN: her password session asks whether it may open one, then asks for one
  const told = await mayOpen(page)
  const held = await openOrganization(page, { name: 'Atelier Robert' })

  // THEN: she is told she may not, and nothing is opened
  expect(held.status()).toBe(404)
  expect(told).toBe(false)
  expect(await countNamed(executeQuery, 'Atelier Robert')).toBe(0)

  // WHEN (control): she signs in with her passkey and asks both again
  await passkeyOperator(page)

  // THEN: she may, and it is open
  expect(await mayOpen(page)).toBe(true)
  await openedId(page, { name: 'Atelier Robert' })
}

/** A colleague of Yanis in the organisation he owns. */
const PARTNER = {
  email: 'ines.caron@acme.example',
  password: 'Verveine-Pont-51!',
  name: 'Inès Caron',
} as const

/** -012: in an organisation she does not own, she changes a role from her passkey session alone. */
const expectChangesRoleWithPasskey = async (
  page: Page,
  executeQuery: Query,
  signIn: (input: { email: string; password: string }) => Promise<unknown>,
  colleagueId: string
): Promise<void> => {
  // GIVEN: an organisation Yanis owns and Inès is a member of
  await passkeyOperator(page)
  const id = await openedId(page, { name: 'Pépinière Morel', owner: MEMBER.email })
  const s = sqlFor(activeDialect())
  await executeQuery(
    `INSERT INTO ${s.auth('member')} (id, organization_id, user_id, role, created_at)
     VALUES ('membership-ines', ${lit(id)}, ${lit(colleagueId)}, 'member', ${s.now})`
  )
  const path = `/api/organizations/${id}/members/membership-ines`
  const storedStanding = async () =>
    (await executeQuery(`SELECT role FROM ${s.auth('member')} WHERE id = 'membership-ines'`)).rows

  // WHEN: her password session makes Inès an owner
  await page.context().clearCookies()
  await signIn({ email: OPERATOR.email, password: OPERATOR.password })
  const held = await page.request.patch(path, { data: { role: 'owner' } })

  // THEN: it is answered 404 and Inès stays a member
  expect(held.status()).toBe(404)
  expect(await storedStanding()).toEqual([{ role: 'member' }])

  // WHEN (control): she signs in with her passkey and asks the same
  await passkeyOperator(page)
  const admitted = await page.request.patch(path, { data: { role: 'owner' } })

  // THEN: Inès owns it too
  expect(admitted.status()).toBe(200)
  expect(await storedStanding()).toEqual([{ role: 'owner' }])
}

/** -013: what she does as the owner of an organisation asks for no passkey. */
const expectOwnerActsWithPassword = async (
  page: Page,
  signIn: (input: { email: string; password: string }) => Promise<unknown>
): Promise<void> => {
  // GIVEN: an organisation she owns, and her password session
  await passkeyOperator(page)
  const path = `/api/organizations/${await openedId(page, { name: 'Studio Robert' })}`
  await page.context().clearCookies()
  await signIn({ email: OPERATOR.email, password: OPERATOR.password })
  expect(await adminPlaneStatuses(page)).toEqual([404, 404])

  // WHEN: she renames it, exports it, then closes it by typing its name
  const renamed = await page.request.patch(path, { data: { name: 'Studio Adèle' } })
  const exported = await page.request.get(`${path}/export`)
  const closed = await page.request.post(`${path}/close`, { data: { name: 'Studio Adèle' } })

  // THEN: each is done, as for any other owner
  expect(renamed.status()).toBe(200)
  expect(exported.status()).toBe(200)
  expect(exported.headers()['content-type']).toContain('application/zip')
  expect(closed.status()).toBe(200)
}

/** -022: what only staff set on an organisation's record is set from her passkey session alone. */
const expectStaffValuesNeedPasskey = async (page: Page, executeQuery: Query): Promise<void> => {
  const open = (name: string, record: Readonly<Record<string, string>>) =>
    page.request.post('/api/organizations', { data: { name, record } })
  const termsOf = async (city: string) =>
    (await executeQuery(`SELECT payment_terms FROM customers WHERE city = ${lit(city)}`)).rows

  // WHEN: her password session opens three: as any owner may, with a value only
  // staff set, and with a name the table does not declare
  const own = await open('Atelier Lille', { city: 'Lille' })
  const staffs = await open('Atelier Nantes', { city: 'Nantes', payment_terms: '60 days' })
  const unknown = await open('Atelier Brest', { city: 'Brest', vat_number: 'FR13000000000' })

  // THEN: the first is open, and the two others are answered 404 and open nothing
  expect([own.status(), staffs.status(), unknown.status()]).toEqual([201, 404, 404])
  expect(await countNamed(executeQuery, 'Atelier Nantes')).toBe(0)
  expect(await countNamed(executeQuery, 'Atelier Brest')).toBe(0)

  // WHEN (control): she signs in with her passkey and gives both again
  await passkeyOperator(page)
  const admitted = await open('Atelier Nantes', { city: 'Nantes', payment_terms: '60 days' })
  const named = await open('Atelier Brest', { city: 'Brest', vat_number: 'FR13000000000' })

  // THEN: the terms are kept, and she is told which name is not declared
  expect(admitted.status(), await admitted.text()).toBe(201)
  expect(await termsOf('Nantes')).toEqual([{ payment_terms: '60 days' }])
  expect(named.status()).toBe(400)
  expect(await named.text()).toContain('vat_number')
}

/** -023: at sign-up her password session opens what anybody may, and her passkey session the rest. */
const expectOpensPastSignUpWithPasskey = async (
  page: Page,
  executeQuery: Query,
  signIn: (input: { email: string; password: string }) => Promise<unknown>
): Promise<void> => {
  const engine = activeDialect()
  // SQLite keeps a yes or no as 1 or 0
  const verify = (verified: boolean) =>
    executeQuery(
      `UPDATE ${sqlFor(engine).auth('user')} SET email_verified = ${engine === 'sqlite' ? Number(verified) : verified} WHERE email = ${lit(OPERATOR.email)}`
    )
  const byPassword = async () => {
    await page.context().clearCookies()
    await signIn({ email: OPERATOR.email, password: OPERATOR.password })
  }

  // WHEN: her password session asks for her first, her address not verified, then verified
  await verify(false)
  await byPassword()
  const toldUnverified = await mayOpen(page)
  const unverified = await openOrganization(page, { name: 'Serres Robert' })
  await verify(true)
  await byPassword()
  const first = await openOrganization(page, { name: 'Vergers Robert' })

  // THEN: the first request is answered 404 and the second opens it, as for anybody
  expect([toldUnverified, unverified.status(), first.status()]).toEqual([false, 404, 201])

  // WHEN: she asks for a further one
  const toldFurther = await mayOpen(page)
  const further = await openOrganization(page, { name: 'Serres Robert' })

  // THEN: it is answered 404, and nothing is opened
  expect([toldFurther, further.status()]).toEqual([false, 404])
  expect(await countNamed(executeQuery, 'Serres Robert')).toBe(0)

  // WHEN (control): she signs in with her passkey, her address not verified again
  await verify(false)
  await passkeyOperator(page)

  // THEN: she may open it, and does
  expect(await mayOpen(page)).toBe(true)
  await openedId(page, { name: 'Serres Robert' })
}

test.describe('US-AUTH-PASSKEYS-004: Require Passkey for Admin With Customers', () => {
  test(
    'APP-AUTH-PASSKEYS-ADMIN-010: an admin password session opens no organisation for somebody else, while her passkey session does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: an app serving customers under requireForAdmin, Yanis, and the
      // operator signed in with her password, holding a passkey
      await startServerWithSchema(customersApp, {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: she opens an organisation for Yanis, by password then by passkey
      // THEN: only the second opens it
      await expectOpensForAnotherWithPasskey(page, executeQuery)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-011: where only staff open an organisation, an admin password session is told it may not and opens none, while her passkey session opens hers',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an app where only staff open an organisation, under
      // requireForAdmin, and the operator signed in with her password
      await startServerWithSchema(customersApp, {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: she opens one for herself, by password then by passkey
      // THEN: only the second opens it, and she is told so beforehand
      await expectOpensHersWithPasskey(page, executeQuery)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-012: an admin password session changes no role in an organisation she does not own, while her passkey session does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: an app serving customers under requireForAdmin, two colleagues,
      // and the operator, holding a passkey
      await startServerWithSchema(customersApp, {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await createAuthenticatedMember(MEMBER)
      const { user: ines } = await createAuthenticatedMember(PARTNER)
      await page.context().clearCookies()
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: she names a second owner of their organisation, by password then by passkey
      // THEN: only the second changes the role
      await expectChangesRoleWithPasskey(page, executeQuery, signIn, ines.id)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-013: an admin who owns an organisation renames, exports and closes it from her password session',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app serving customers under requireForAdmin, and the operator, holding a passkey
      await startServerWithSchema(customersApp, {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: her password session renames, exports and closes the one she owns
      // THEN: each is done, though the admin plane is closed to that session
      await expectOwnerActsWithPassword(page, signIn)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-022: an admin password session gives an organisation it opens no value only staff set, while her passkey session does',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an app where anybody signed in opens an organisation and describes it,
      // under requireForAdmin, and the operator signed in with her password
      await startServerWithSchema(describedApp, {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: she opens some with values, by password then by passkey
      // THEN: a value only staff set is kept from the second alone
      await expectStaffValuesNeedPasskey(page, executeQuery)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-023: where a person opens one at sign-up, an admin password session opens her first with a verified address and no other, while her passkey session opens a further one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an app where a person opens her first organisation, under
      // requireForAdmin, and the operator signed in with her password
      await startServerWithSchema(signUpApp, {
        adminBootstrap: OPERATOR,
        env: PASSKEY_SERVER_ENV,
      })
      await passwordOperatorWithPasskey(page, signIn)

      // WHEN: she opens her first and a further one, by password then by passkey
      // THEN: her password opens what it opens for anybody, and her passkey the rest
      await expectOpensPastSignUpWithPasskey(page, executeQuery, signIn)
    }
  )

  test(
    'APP-AUTH-PASSKEYS-ADMIN-ORGANIZATIONS-REGRESSION: an admin password session opens, describes and staffs customer organisations as any other person does, while her passkey session acts as staff',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedMember, executeQuery }) => {
      const portal = await test.step('Setup: the customer portal, and a new passkey', async () => {
        await startServerWithSchema(customersApp, {
          adminBootstrap: OPERATOR,
          env: PASSKEY_SERVER_ENV,
        })
        await createAuthenticatedMember(MEMBER)
        const { user: ines } = await createAuthenticatedMember(PARTNER)
        await page.context().clearCookies()
        return { inesId: ines.id, passkey: await passwordOperatorWithPasskey(page, signIn) }
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-010: an admin password session opens no organisation for somebody else', async () => {
        await expectOpensForAnotherWithPasskey(page, executeQuery)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-011: where only staff open one, an admin password session is told it may not and opens none', async () => {
        // -010 left the passkey session open.
        await page.context().clearCookies()
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        await expectOpensHersWithPasskey(page, executeQuery)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-012: an admin password session changes no role in an organisation she does not own', async () => {
        await expectChangesRoleWithPasskey(page, executeQuery, signIn, portal.inesId)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-013: an admin renames, exports and closes the one she owns from her password session', async () => {
        await expectOwnerActsWithPassword(page, signIn)
      })

      // Rebooted: another rule of who opens an organisation
      const signUpPasskey =
        await test.step('Setup: the portal opening one at sign-up, and a new passkey', async () => {
          await portal.passkey.remove()
          await page.context().clearCookies()
          await startServerWithSchema(signUpApp, {
            adminBootstrap: OPERATOR,
            env: PASSKEY_SERVER_ENV,
            freshDatabase: true,
          })
          return await passwordOperatorWithPasskey(page, signIn)
        })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-023: at sign-up, an admin password session opens her first with a verified address and no other', async () => {
        await expectOpensPastSignUpWithPasskey(page, executeQuery, signIn)
      })

      // Rebooted: an app where opening one describes it in a record
      await test.step('Setup: the portal describing each organisation, and a new passkey', async () => {
        await signUpPasskey.remove()
        await page.context().clearCookies()
        await startServerWithSchema(describedApp, {
          adminBootstrap: OPERATOR,
          env: PASSKEY_SERVER_ENV,
          freshDatabase: true,
        })
        await passwordOperatorWithPasskey(page, signIn)
      })

      await test.step('APP-AUTH-PASSKEYS-ADMIN-022: an admin password session gives an organisation it opens no value only staff set', async () => {
        await expectStaffValuesNeedPasskey(page, executeQuery)
      })
    }
  )
})
