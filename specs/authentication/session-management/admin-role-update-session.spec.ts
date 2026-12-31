/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import type { AuthResult, SignUpData } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * E2E Tests for the session integrity of an admin role update
 *
 * Route under test: `PATCH /api/auth/admin/users/:id` (admin-only). An admin
 * changes another account's role; the change must reach that account's NEXT
 * request, and the response must leave every session exactly where it was.
 *
 * The rule: the response sets NO session cookie on either
 * posture. Roles are read from the account on every request, so the new role
 * reaches the edited user without any cookie being written for anyone.
 *
 * Postures:
 * - Loopback (default harness): specs 001–003.
 * - Public: spec 004 declares a canonical https `BASE_URL`, the signal the
 *   posture resolver keys on (see `specs/security/csrf-enforcement.spec.ts`
 *   HARNESS NOTE); Better Auth then issues `__Secure-better-auth.session_token`
 *   with `Secure`, while the socket still binds loopback.
 */

const ADMIN = { email: 'ops-admin@example.com', password: 'OpsAdminPass123!', name: 'Ops Admin' }
const MEMBER = {
  email: 'field-agent@example.com',
  password: 'FieldAgentPass123!',
  name: 'Field Agent',
}

/** A tasks table members may write to and viewers may not, so a role change is observable. */
const APP_WITH_TASKS = {
  name: 'role-update-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { create: ['admin', 'member'] },
    },
  ],
} as const

/** Origin of the server this test booted, for a request context with its own cookie jar. */
const serverOrigin = (): string => {
  const serverUrl = (test.info() as unknown as { _serverUrl?: string })._serverUrl
  if (!serverUrl) throw new Error('no server URL — call startServerWithSchema first')
  return new URL(serverUrl).origin
}

/** Every `Set-Cookie` value on a response that names the session cookie, under any prefix. */
const sessionCookiesSetBy = (response: APIResponse): readonly string[] =>
  response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value)
    .filter((value) => /^(__Secure-|__Host-)?better-auth\.session_token=/.test(value))

/**
 * Sign the member up, move their session into a request context of its own
 * (the member's "other device"), then sign the admin in on the page. The page's
 * `request` is therefore the ADMIN and `memberDevice` is the MEMBER.
 */
const memberElsewhereThenAdmin = async (
  page: Page,
  createAuthenticatedUser: (data?: Partial<SignUpData>) => Promise<AuthResult>,
  createAuthenticatedAdmin: (data?: Partial<SignUpData>) => Promise<AuthResult>
): Promise<{ memberId: string; memberDevice: APIRequestContext }> => {
  const { user } = await createAuthenticatedUser(MEMBER)
  const memberDevice = await playwrightRequest.newContext({
    baseURL: serverOrigin(),
    storageState: await page.context().storageState(),
  })
  await page.context().clearCookies()
  await createAuthenticatedAdmin(ADMIN)
  return { memberId: user.id, memberDevice }
}

test.describe('US-AUTH-SESSION-MANAGEMENT-ADMIN-ROLE-UPDATE: Admin Role Update Session', () => {
  // ============================================================================
  // @spec tests - one per acceptance criterion
  // ============================================================================

  test(
    'API-AUTH-ADMIN-ROLE-UPDATE-001: the role-update response sets no session cookie',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a member signed in on their own device, and an admin signed in here
      await startServerWithSchema(APP_WITH_TASKS)
      const { memberId, memberDevice } = await memberElsewhereThenAdmin(
        page,
        createAuthenticatedUser,
        createAuthenticatedAdmin
      )

      // WHEN: the admin demotes the member to viewer
      const response = await request.patch(`/api/auth/admin/users/${memberId}`, {
        data: { role: 'viewer' },
      })

      // THEN: the update succeeds and its response writes no session cookie —
      // not the member's token, not a refreshed admin token, under no name
      expect(response.status()).toBe(200)
      expect(await response.json()).toMatchObject({ success: true })
      expect(sessionCookiesSetBy(response)).toEqual([])
      await memberDevice.dispose()
    }
  )

  test(
    'API-AUTH-ADMIN-ROLE-UPDATE-002: after updating another account, the admin is still signed in as themselves',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a member signed in on their own device, and an admin signed in here
      await startServerWithSchema(APP_WITH_TASKS)
      const { memberId, memberDevice } = await memberElsewhereThenAdmin(
        page,
        createAuthenticatedUser,
        createAuthenticatedAdmin
      )

      // WHEN: the admin demotes the member to viewer
      const response = await request.patch(`/api/auth/admin/users/${memberId}`, {
        data: { role: 'viewer' },
      })
      expect(response.status()).toBe(200)

      // THEN: the admin's next request is the admin's — not the member they edited
      const session = await request.get('/api/auth/get-session')
      expect(session.status()).toBe(200)
      const body = (await session.json()) as { user?: { email?: string } } | null
      expect(body?.user?.email).toBe(ADMIN.email)

      // AND: the admin can still use an admin route with that same session
      const second = await request.patch(`/api/auth/admin/users/${memberId}`, {
        data: { role: 'member' },
      })
      expect(second.status()).toBe(200)
      await memberDevice.dispose()
    }
  )

  test(
    'API-AUTH-ADMIN-ROLE-UPDATE-003: the edited user keeps their session and their next request is judged by the new role',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a member who can create tasks from their own device, and an admin signed in here
      await startServerWithSchema(APP_WITH_TASKS)
      const { memberId, memberDevice } = await memberElsewhereThenAdmin(
        page,
        createAuthenticatedUser,
        createAuthenticatedAdmin
      )
      const before = await memberDevice.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Inspect pump station 4' } },
      })
      expect(before.status()).toBe(201)

      // WHEN: the admin demotes the member to viewer
      const response = await request.patch(`/api/auth/admin/users/${memberId}`, {
        data: { role: 'viewer' },
      })
      expect(response.status()).toBe(200)

      // THEN: the member is still signed in on their device — no re-sign-in
      const session = await memberDevice.get('/api/auth/get-session')
      const body = (await session.json()) as { user?: { email?: string } } | null
      expect(body?.user?.email).toBe(MEMBER.email)

      // AND: their very next write is refused as a viewer's (404, anti-enumeration)
      const after = await memberDevice.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Inspect pump station 5' } },
      })
      expect(after.status()).toBe(404)
      await memberDevice.dispose()
    }
  )

  test(
    'API-AUTH-ADMIN-ROLE-UPDATE-004: on a public bind the role-update response sets no session cookie and the admin stays signed in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a public deployment — a canonical https origin turns secure cookies on
      await startServerWithSchema(APP_WITH_TASKS, {
        env: { BASE_URL: 'https://ops.example.com' },
      })

      // AND: a member account, and an admin signed in here. Sign-up is the only
      // auth call that carries no cookie, so it is the one Better Auth's origin
      // check lets through on this posture; the admin role is granted in the
      // database, as the admin fixture itself does for a first admin.
      const { user: member } = await signUp(MEMBER)
      await page.context().clearCookies()
      const { user: admin } = await signUp(ADMIN)
      const isSqlite =
        (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
      await executeQuery(
        isSqlite
          ? "UPDATE auth_user SET role = 'admin' WHERE id = ?"
          : "UPDATE auth.user SET role = 'admin' WHERE id = $1",
        [admin.id]
      )

      // Control: this posture really issues the `__Secure-` session cookie with `Secure`
      const issued = (await page.context().cookies()).filter((cookie) =>
        cookie.name.endsWith('better-auth.session_token')
      )
      expect(issued.map((cookie) => [cookie.name, cookie.secure])).toEqual([
        ['__Secure-better-auth.session_token', true],
      ])

      // WHEN: the admin demotes the member to viewer
      const response = await request.patch(`/api/auth/admin/users/${member.id}`, {
        data: { role: 'viewer' },
      })

      // THEN: no session cookie is written — neither the `__Secure-` one Better
      // Auth reads here nor a bare-named one it would ignore (and send without `Secure`)
      expect(response.status()).toBe(200)
      expect(sessionCookiesSetBy(response)).toEqual([])

      // AND: the admin's next request is still the admin's
      const session = await request.get('/api/auth/get-session')
      const body = (await session.json()) as { user?: { email?: string } } | null
      expect(body?.user?.email).toBe(ADMIN.email)
    }
  )

  // ============================================================================
  // @regression test - the whole workflow, one step per criterion
  // ============================================================================

  test(
    'API-AUTH-ADMIN-ROLE-UPDATE-REGRESSION: an admin role update reaches the edited user and leaves every session where it was',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signUp,
      executeQuery,
    }) => {
      // GIVEN: a member signed in on their own device who can create tasks, and an admin here
      await startServerWithSchema(APP_WITH_TASKS)
      const { memberId, memberDevice } = await memberElsewhereThenAdmin(
        page,
        createAuthenticatedUser,
        createAuthenticatedAdmin
      )
      const before = await memberDevice.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Inspect pump station 4' } },
      })
      expect(before.status()).toBe(201)

      await test.step('API-AUTH-ADMIN-ROLE-UPDATE-001: the response sets no session cookie', async () => {
        const response = await request.patch(`/api/auth/admin/users/${memberId}`, {
          data: { role: 'viewer' },
        })
        expect(response.status()).toBe(200)
        expect(sessionCookiesSetBy(response)).toEqual([])
      })

      await test.step('API-AUTH-ADMIN-ROLE-UPDATE-002: the admin is still signed in as themselves', async () => {
        const session = await request.get('/api/auth/get-session')
        const body = (await session.json()) as { user?: { email?: string } } | null
        expect(body?.user?.email).toBe(ADMIN.email)
        const again = await request.patch(`/api/auth/admin/users/${memberId}`, {
          data: { role: 'viewer' },
        })
        expect(again.status()).toBe(200)
      })

      await test.step('API-AUTH-ADMIN-ROLE-UPDATE-003: the edited user is judged by the new role', async () => {
        const session = await memberDevice.get('/api/auth/get-session')
        const body = (await session.json()) as { user?: { email?: string } } | null
        expect(body?.user?.email).toBe(MEMBER.email)
        const after = await memberDevice.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Inspect pump station 5' } },
        })
        expect(after.status()).toBe(404)
        await memberDevice.dispose()
      })

      await test.step('API-AUTH-ADMIN-ROLE-UPDATE-004: a public bind sets no session cookie either', async () => {
        // The same database survives the re-boot, so this step uses accounts of its own
        await startServerWithSchema(APP_WITH_TASKS, {
          env: { BASE_URL: 'https://ops.example.com' },
        })
        await page.context().clearCookies()
        const { user: member } = await signUp({
          email: 'night-agent@example.com',
          password: 'NightAgentPass123!',
          name: 'Night Agent',
        })
        await page.context().clearCookies()
        const { user: admin } = await signUp({
          email: 'night-admin@example.com',
          password: 'NightAdminPass123!',
          name: 'Night Admin',
        })
        const isSqlite =
          (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
        await executeQuery(
          isSqlite
            ? "UPDATE auth_user SET role = 'admin' WHERE id = ?"
            : "UPDATE auth.user SET role = 'admin' WHERE id = $1",
          [admin.id]
        )
        const response = await request.patch(`/api/auth/admin/users/${member.id}`, {
          data: { role: 'viewer' },
        })
        expect(response.status()).toBe(200)
        expect(sessionCookiesSetBy(response)).toEqual([])
        const session = await request.get('/api/auth/get-session')
        const body = (await session.json()) as { user?: { email?: string } } | null
        expect(body?.user?.email).toBe('night-admin@example.com')
      })
    }
  )
})
