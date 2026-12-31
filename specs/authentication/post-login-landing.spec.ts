/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Post-Login Landing
 *
 * Source: docs/user-stories/as-developer/authentication/post-login-landing.md
 * User Story: US-AUTH-POST-LOGIN-LANDING
 *
 * The engine resolves a configurable landing path (`auth.landingPath`)
 * by walking `auth.roles[]` in declaration order and selecting the first
 * matching `defaultLanding`. Templates substitute
 * `$currentUser.assignments.<table>[0]` for single-record landings; the
 * role's `pickerLanding` is the multi-record fallback. No matching role
 * → `auth.noAccessPath` (default `/403`).
 */

const auth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [
    { name: 'engineer', defaultLanding: '/admin' },
    {
      name: 'customer-admin',
      defaultLanding: '/portal/clients/$currentUser.assignments.clients[0]',
      pickerLanding: '/portal/select/clients',
    },
  ],
  scopeTables: ['clients', 'projects'],
  defaultRole: 'customer-admin',
  landingPath: '/portal',
  noAccessPath: '/403',
}

const multiScopeAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [
    { name: 'engineer', defaultLanding: '/admin' },
    {
      name: 'customer-admin',
      defaultLanding: '/portal/clients/$currentUser.assignments.clients[0]',
      pickerLanding: '/portal/select/clients',
    },
    {
      name: 'customer-member',
      defaultLanding: '/portal/projects/$currentUser.assignments.projects[0]',
      pickerLanding: '/portal/select/projects',
    },
  ],
  scopeTables: ['clients', 'projects'],
  defaultRole: 'customer-admin',
  landingPath: '/portal',
  noAccessPath: '/403',
}

/**
 * An expenses app that needs no role of its own: the two built-in roles are
 * listed only to choose where each lands. Finance (admin) reviews claims,
 * members file their own.
 */
const builtInLandingApp = {
  name: 'halden-expenses',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [
      { name: 'admin', defaultLanding: '/review' },
      { name: 'member', defaultLanding: '/my-expenses' },
    ],
    landingPath: '/home',
  },
  pages: [
    {
      name: 'home',
      path: '/home',
      access: { require: 'authenticated' as const, redirectTo: '/sign-in' },
      components: [],
    },
    {
      name: 'review',
      path: '/review',
      access: 'authenticated' as const,
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Review' }],
    },
    {
      name: 'my-expenses',
      path: '/my-expenses',
      access: 'authenticated' as const,
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'My expenses' }],
    },
  ],
}

/**
 * APP-AUTH-LANDING-008 — the same expenses app declaring ONLY the member's
 * landing. Listing a built-in role changes where it lands
 * and nothing else: the member stays a member, on the operator console and
 * under row-level rules.
 */
const memberOnlyLandingApp = {
  name: 'halden-expenses',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'member', defaultLanding: '/mine' }],
    landingPath: '/home',
  },
  tables: [
    {
      id: 1,
      name: 'expenses',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const, create: 'all' as const },
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/home',
      access: { require: 'authenticated' as const, redirectTo: '/sign-in' },
      components: [],
    },
    {
      name: 'mine',
      path: '/mine',
      access: 'authenticated' as const,
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'My expenses' }],
    },
  ],
}

/**
 * APP-AUTH-LANDING-009 — a co-working space whose staff hold custom roles
 * with bare-URL landings: editors run the site at /editor, coworkers reach
 * their member area at /varendouce. The built-in admin is listed for its landing
 * only. Editors are declared first, so a coworker landing on /varendouce also
 * proves the editor's bare URL did not catch them.
 */
const coworkingLandingApp = {
  name: 'la-varendouce',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    defaultRole: 'viewer',
    landingPath: '/app',
    roles: [
      { name: 'editor', level: 30, defaultLanding: '/editor' },
      { name: 'coworker', level: 20, defaultLanding: '/varendouce' },
      { name: 'admin', defaultLanding: '/editor' },
    ],
  },
  pages: [
    { name: 'connexion', path: '/connexion', access: 'all' as const, components: [] },
    {
      name: 'app-landing',
      path: '/app',
      access: { require: 'authenticated' as const, redirectTo: '/connexion' },
      components: [],
    },
    {
      name: 'editor-home',
      path: '/editor',
      access: ['editor', 'admin'],
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Editor' }],
    },
    {
      name: 'member-area',
      path: '/varendouce',
      access: ['coworker'],
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'La Varendouce' }],
    },
    { name: 'forbidden', path: '/403', access: 'authenticated' as const, components: [] },
  ],
}

test.describe('US-AUTH-POST-LOGIN-LANDING: Post-Login Landing', () => {
  test(
    'APP-AUTH-LANDING-001: Better Auth global admin redirects to role-specific defaultLanding',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A configured app with an engineer role that has defaultLanding=/admin
      await startServerWithSchema({
        name: 'landing-app',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          { name: 'admin-home', path: '/admin', access: ['engineer'], components: [] },
          {
            name: 'portal-landing',
            path: '/portal',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [],
          },
        ],
      } as never)

      await createAuthenticatedAdmin({
        email: 'engineer@example.com',
        password: 'SecurePass123!',
        name: 'Engineer',
      })

      // WHEN: Engineer (global admin) visits auth.landingPath
      await page.goto('/portal')

      // THEN: Engine resolves engineer.defaultLanding → /admin
      await expect(page).toHaveURL(/\/admin$/)
    }
  )

  test(
    'APP-AUTH-LANDING-002: single user_access row substitutes assignment token in defaultLanding',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user with exactly one user_access row pointing at one client
      await startServerWithSchema({
        name: 'landing-app',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          {
            name: 'client-detail',
            path: '/portal/clients/:id',
            access: 'authenticated',
            components: [{ type: 'text', content: 'Client detail' }],
          },
          {
            name: 'portal-landing',
            path: '/portal',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      // WHEN: Alice visits /portal
      await page.goto('/portal')

      // THEN: Engine substitutes $currentUser.assignments.clients[0]=c1 into defaultLanding
      await expect(page).toHaveURL(/\/portal\/clients\/c1$/)
    }
  )

  test(
    'APP-AUTH-LANDING-003: multi-record same scope redirects to pickerLanding',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User with two clients in user_access
      await startServerWithSchema({
        name: 'landing-app',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          {
            name: 'client-picker',
            path: '/portal/select/clients',
            access: 'authenticated',
            components: [
              {
                type: 'list',
                props: { id: 'clients' },
                dataSource: {
                  table: 'clients',
                  filter: [
                    { field: 'id', operator: 'in', value: '$currentUser.assignments.clients' },
                  ],
                },
                children: [{ type: 'text', content: '$record.name' }],
              },
            ],
          },
          {
            name: 'portal-landing',
            path: '/portal',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'multi@example.com',
        password: 'SecurePass123!',
        name: 'Multi',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1', 'c2'], 'customer-admin')`,
      ])

      // WHEN: Multi-tenant user visits /portal
      await page.goto('/portal')

      // THEN: Engine sees count > 1 for templated defaultLanding, redirects to pickerLanding
      await expect(page).toHaveURL(/\/portal\/select\/clients$/)
    }
  )

  test(
    'APP-AUTH-LANDING-004: assignments across multiple roles follow role declaration order',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User with one client (customer-admin role) AND one project (customer-member role).
      // customer-admin is declared first in roles[], so its landing should win.
      await startServerWithSchema({
        name: 'landing-multi-app',
        auth: multiScopeAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          { name: 'projects', fields: [{ name: 'name', type: 'single-line-text' }] },
        ],
        pages: [
          {
            name: 'client-detail',
            path: '/portal/clients/:id',
            access: 'authenticated',
            components: [],
          },
          {
            name: 'project-detail',
            path: '/portal/projects/:id',
            access: 'authenticated',
            components: [],
          },
          {
            name: 'portal-landing',
            path: '/portal',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'multi-scope@example.com',
        password: 'SecurePass123!',
        name: 'MultiScope',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        "INSERT INTO projects (id, name) VALUES ('p1', 'Alpha')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'projects', ARRAY['p1'], 'customer-member')`,
      ])

      // WHEN: User visits /portal
      await page.goto('/portal')

      // THEN: Lands on the client detail (customer-admin role declared before customer-member)
      await expect(page).toHaveURL(/\/portal\/clients\/c1$/)
    }
  )

  test(
    'APP-AUTH-LANDING-005: unauthenticated visitor redirects to /login with redirect param',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A landing path with an unauthenticated visitor
      await startServerWithSchema({
        name: 'landing-app',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          { name: 'login', path: '/login', access: 'all', components: [] },
          {
            name: 'portal-landing',
            path: '/portal',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [],
          },
        ],
      } as never)

      // WHEN: Anonymous visitor lands on /portal
      await page.goto('/portal')

      // THEN: Existing access.redirectTo guard fires before the landing resolver
      await expect(page).toHaveURL(/\/login\?redirect=%2Fportal$/)
    }
  )

  test(
    'APP-AUTH-LANDING-006: authenticated user with no matching role redirects to noAccessPath',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A non-admin user with zero user_access rows; customer-admin defaultLanding
      // requires assignments.clients to exist.
      await startServerWithSchema({
        name: 'landing-app',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          { name: 'forbidden', path: '/403', access: 'authenticated', components: [] },
          {
            name: 'portal-landing',
            path: '/portal',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [],
          },
        ],
      } as never)

      await createAuthenticatedUser({
        email: 'lonely@example.com',
        password: 'SecurePass123!',
        name: 'Lonely',
      })

      // WHEN: User with no scope visits /portal
      await page.goto('/portal')

      // THEN: No role matches → fall through to auth.noAccessPath
      await expect(page).toHaveURL(/\/403$/)
    }
  )

  test(
    'APP-AUTH-LANDING-REGRESSION: full post-login landing workflow',
    { tag: ['@regression', '@domain:authentication'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      executeQuery,
      signUp,
      signIn,
      signOut,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(60_000)

      // GIVEN: A configured landing app with all redirect arms exercised in one run
      await startServerWithSchema({
        name: 'landing-regression',
        auth,
        tables: [{ name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] }],
        pages: [
          { name: 'login', path: '/login', access: 'all', components: [] },
          { name: 'admin-home', path: '/admin', access: ['engineer'], components: [] },
          { name: 'forbidden', path: '/403', access: 'authenticated', components: [] },
          {
            name: 'client-detail',
            path: '/portal/clients/:id',
            access: 'authenticated',
            components: [],
          },
          {
            name: 'portal-landing',
            path: '/portal',
            access: { require: 'authenticated', redirectTo: '/login' },
            components: [],
          },
        ],
      } as never)

      await test.step('APP-AUTH-LANDING-005: anonymous redirects to /login', async () => {
        // Use a fresh context with the same baseURL as the test page so the
        // server-relative `/portal` resolves correctly. `browser.newContext()`
        // does NOT inherit baseURL from the default Playwright context, so we
        // forward it explicitly from the page fixture (which `signUp`/etc.
        // configured for us). Cookies are still isolated, keeping the
        // "anonymous visitor" scenario clean.
        const baseURL = (
          page.context() as unknown as {
            _options?: { baseURL?: string }
          }
        )._options?.baseURL
        const ctx = await browser.newContext(baseURL ? { baseURL } : {})
        const anonPage = await ctx.newPage()
        await anonPage.goto('/portal')
        await expect(anonPage).toHaveURL(/\/login/)
      })

      await test.step('APP-AUTH-LANDING-002: single-record user lands on detail via templated defaultLanding', async () => {
        const { user } = await signUp({
          email: 'single@example.com',
          password: 'SecurePass123!',
          name: 'Single',
        })
        await executeQuery([
          "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
          `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
        ])
        await page.goto('/portal')
        await expect(page).toHaveURL(/\/portal\/clients\/c1$/)
      })

      await test.step('APP-AUTH-LANDING-001: global admin lands on /admin via engineer role', async () => {
        // `createAuthenticatedAdmin` runs through the `page` fixture (the only
        // context with the auth API + serverUrl base), so we drive the admin
        // assertion through `page` itself. Cookies persist from the previous
        // step, but the admin sign-in flow inside `createAuthenticatedAdmin`
        // re-authenticates and replaces the session, which is the behaviour
        // the spec is asserting.
        await createAuthenticatedAdmin({
          email: 'eng@example.com',
          password: 'SecurePass123!',
          name: 'Eng',
        })
        await page.goto('/portal')
        await expect(page).toHaveURL(/\/admin/)
      })

      await test.step('APP-AUTH-LANDING-003: multi-record same scope lands on pickerLanding', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-AUTH-LANDING-004: multi-role assignments follow declaration order', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-AUTH-LANDING-006: no matching role lands on auth.noAccessPath', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      // ── Story: APP-AUTH-LANDING-REGRESSION-2 ──
      {
        await test.step('APP-AUTH-LANDING-REGRESSION-2: finance and a member each land on their own page after signing in', async () => {
          await startServerWithSchema(builtInLandingApp, { freshDatabase: true })
        })

        await test.step('APP-AUTH-LANDING-007: built-in roles land where they are told', async () => {
          await createAuthenticatedMember({ email: 'lea.morel@halden.example', name: 'Léa Morel' })
          await page.goto('/home')
          await expect(page).toHaveURL(/\/my-expenses$/)
          await createAuthenticatedAdmin({
            email: 'camille.roux@halden.example',
            name: 'Camille Roux',
          })
          await page.goto('/home')
          await expect(page).toHaveURL(/\/review$/)
        })

        await test.step('APP-AUTH-LANDING-008: a member listed for a landing only is not an admin', async () => {
          await startServerWithSchema(memberOnlyLandingApp)
          await createAuthenticatedMember({
            email: 'hugo.martin@halden.example',
            name: 'Hugo Martin',
          })
          expect((await page.request.get('/_admin', { maxRedirects: 0 })).status()).toBe(404)
        })
      }

      // ── Story: APP-AUTH-LANDING-REGRESSION-3 ──
      {
        await test.step('APP-AUTH-LANDING-REGRESSION-3: coworkers and editors each land on their own page', async () => {
          await startServerWithSchema(coworkingLandingApp, { freshDatabase: true })
        })

        await test.step('APP-AUTH-LANDING-009: a custom role with a bare-URL landing sends the people who hold it there', async () => {
          const ines = await createAuthenticatedUser({
            email: 'ines.durand@la-varendouce.example',
            password: 'SecurePass123!',
            name: 'Inès Durand',
          })
          await executeQuery(`UPDATE auth.user SET role = 'coworker' WHERE id = $1`, [ines.user.id])
          await signOut()
          await signIn({ email: 'ines.durand@la-varendouce.example', password: 'SecurePass123!' })
          await page.goto('/app')
          await expect(page).toHaveURL(/\/varendouce$/)
          await expect(page.getByRole('heading', { name: 'La Varendouce' })).toBeVisible()
        })
      }
    }
  )

  test(
    'APP-AUTH-LANDING-007: a built-in role listed with a defaultLanding sends its members there, with no custom role',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the built-in admin lands on /review and the built-in member on
      // /my-expenses — no custom role declared
      await startServerWithSchema(builtInLandingApp)

      // WHEN: a member reaches the landing path
      await createAuthenticatedMember({
        email: 'lea.morel@halden.example',
        name: 'Léa Morel',
      })
      await page.goto('/home')

      // THEN: she lands on her own expenses
      await expect(page).toHaveURL(/\/my-expenses$/)
      await expect(page.getByRole('heading', { name: 'My expenses' })).toBeVisible()

      // WHEN: an admin reaches it
      await createAuthenticatedAdmin({
        email: 'camille.roux@halden.example',
        name: 'Camille Roux',
      })
      await page.goto('/home')

      // THEN: she lands on the review queue
      await expect(page).toHaveURL(/\/review$/)
    }
  )

  test(
    'APP-AUTH-LANDING-008: a member listed only for a landing stays a member — the console and the admin API 404, and row rules still apply',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an expenses app that lists the built-in member for its landing only
      await startServerWithSchema(memberOnlyLandingApp)

      // WHEN: Léa, a member, signs in
      const { user } = await createAuthenticatedMember({
        email: 'lea.morel@halden.example',
        name: 'Léa Morel',
      })
      await executeQuery([
        `INSERT INTO expenses (label, owner_id) VALUES ('Train to Lyon', '${user.id}'), ('Team dinner', 'someone-else')`,
      ])

      // THEN: she lands where the member's landing says (positive control)
      await page.goto('/home')
      await expect(page).toHaveURL(/\/mine$/)

      // AND: the operator console does not exist for her
      expect((await page.request.get('/_admin', { maxRedirects: 0 })).status()).toBe(404)

      // AND: neither does the admin API
      expect((await page.request.get('/api/admin/config/version')).status()).toBe(404)

      // AND: the row rule still applies to her — she lists her own expense only
      const list = await page.request.get('/api/tables/expenses/records')
      expect(list.status()).toBe(200)
      const { records } = (await list.json()) as { records: { fields: { label: string } }[] }
      expect(records.map((r) => r.fields.label)).toEqual(['Train to Lyon'])
    }
  )

  test(
    'APP-AUTH-LANDING-009: a custom role with a bare-URL landing sends the people who hold it there, and nobody else',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      // GIVEN: editors land on /editor, coworkers on /varendouce, the admin on /editor
      await startServerWithSchema(coworkingLandingApp)

      const landingOf = async (): Promise<string | null> => {
        const response = await page.request.get('/app', { maxRedirects: 0 })
        expect(response.status()).toBe(302)
        return new URL(response.headers()['location'] ?? '', 'http://landing.test').pathname
      }

      // AND: Inès is a coworker, Marc an editor (custom roles set on the account)
      const ines = await createAuthenticatedUser({
        email: 'ines.durand@la-varendouce.example',
        password: 'SecurePass123!',
        name: 'Inès Durand',
      })
      await executeQuery(`UPDATE auth.user SET role = 'coworker' WHERE id = $1`, [ines.user.id])
      await signOut()
      const marc = await createAuthenticatedUser({
        email: 'marc.lefevre@la-varendouce.example',
        password: 'SecurePass123!',
        name: 'Marc Lefèvre',
      })
      await executeQuery(`UPDATE auth.user SET role = 'editor' WHERE id = $1`, [marc.user.id])
      await signOut()

      // WHEN: the coworker reaches the landing path
      await signIn({ email: 'ines.durand@la-varendouce.example', password: 'SecurePass123!' })

      // THEN: she lands in the member area — not on the editor's landing
      // declared before hers, and not on the no-access path
      expect(await landingOf()).toBe('/varendouce')
      await signOut()

      // WHEN: the editor reaches it
      await signIn({ email: 'marc.lefevre@la-varendouce.example', password: 'SecurePass123!' })

      // THEN: he lands on the editor's page
      expect(await landingOf()).toBe('/editor')
      await signOut()

      // WHEN: an account holding none of the listed roles reaches it
      await createAuthenticatedUser({
        email: 'visiteur@la-varendouce.example',
        password: 'SecurePass123!',
        name: 'Visiteur',
      })

      // THEN: a bare URL is not a catch-all — it still goes to the no-access path
      expect(await landingOf()).toBe('/403')
      await signOut()

      // WHEN: the admin reaches it (control)
      await createAuthenticatedAdmin({
        email: 'direction@la-varendouce.example',
        password: 'SecurePass123!',
        name: 'Direction',
      })

      // THEN: the admin lands on the landing listed for it
      expect(await landingOf()).toBe('/editor')
    }
  )
})
