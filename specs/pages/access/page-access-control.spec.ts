/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Page Access Control
 *
 * Source: docs/user-stories/as-developer/pages/access/page-access-control.md
 * User Story: US-PAGES-ACCESS-PAGE-ACCESS-CONTROL
 *
 * Three surfaces: public pages, authenticated pages, role-based access. The single
 * @regression below boots one or more fresh servers per surface (public,
 * authenticated, role-based) so auth/session state from one surface cannot
 * leak into the next — mirroring the reset pattern used by
 * APP-PAGES-ACCESS-PUBLISHING-REGRESSION.
 */

test.describe('US-PAGES-ACCESS-PAGE-ACCESS-CONTROL: Page Access Control', () => {
  // ── Surface 1: Public Pages (APP-PAGES-ACCESS-001..004) ─────────────────

  test(
    'APP-PAGES-ACCESS-001: pages without access property default to public access',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page without any access property configured
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
          },
        ],
      })

      // WHEN: navigating to the page without authentication
      await page.goto('/')

      // THEN: the page should be accessible and content visible
      await expect(page.locator('h1')).toContainText('Welcome')
    }
  )

  test(
    'APP-PAGES-ACCESS-002: explicit access all behaves identically to omitting',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with explicit access: 'all'
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'about',
            path: '/about',
            access: 'all',
            meta: { lang: 'en-US', title: 'About', description: 'About' },
            components: [{ type: 'text', content: 'About us', props: { id: 'about-content' } }],
          },
        ],
      })

      // WHEN: navigating to the page without authentication
      await page.goto('/about')

      // THEN: the page content should be visible
      await expect(page.locator('#about-content')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCESS-003: public pages do not require authentication',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a public page in an app with auth configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
          },
        ],
      })

      // WHEN: navigating to the public page without logging in
      await page.goto('/')

      // THEN: the page should render without requiring authentication
      await expect(page.locator('h1')).toContainText('Welcome')
    }
  )

  test(
    'APP-PAGES-ACCESS-004: public pages render correctly for anonymous visitors',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a public page with content sections in an app with auth configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [
              { type: 'text', element: 'h2', content: 'Welcome' },
              { type: 'text', content: 'Public content', props: { id: 'public-content' } },
            ],
          },
        ],
      })

      // WHEN: an anonymous visitor navigates to the page
      const response = await page.goto('/')

      // THEN: the page should return 200 and content should be visible
      expect(response?.status()).toBe(200)
      await expect(page.locator('#public-content')).toBeVisible()
    }
  )

  // ── Surface 2: Authenticated Pages (APP-PAGES-ACCESS-005..009) ──────────

  test(
    'APP-PAGES-ACCESS-005: access authenticated requires user to be logged in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with access: 'authenticated' and auth configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'dashboard',
            path: '/dashboard',
            access: 'authenticated',
            meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
            components: [{ type: 'text', element: 'h2', content: 'Dashboard' }],
          },
        ],
      })

      // WHEN: an unauthenticated user navigates to the protected page
      await page.goto('/dashboard')

      // THEN: the dashboard content should not be visible
      await expect(page.locator('h1:has-text("Dashboard")')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-ACCESS-006: unauthenticated users are redirected to configured redirectTo path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a protected page with redirectTo: '/login' and a login page
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'settings',
            path: '/settings',
            access: { require: 'authenticated', redirectTo: '/login' },
            meta: { lang: 'en-US', title: 'Settings', description: 'Settings' },
            components: [{ type: 'text', element: 'h2', content: 'Settings' }],
          },
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Login' },
            components: [{ type: 'text', element: 'h2', content: 'Login' }],
          },
        ],
      })

      // WHEN: an unauthenticated user navigates to the protected page
      await page.goto('/settings')

      // THEN: the user should be redirected to the login page
      await expect(page).toHaveURL(/\/login/)
    }
  )

  test(
    'APP-PAGES-ACCESS-007: unauthorized access returns 404 not 403',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with access: 'authenticated' and auth configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'dashboard',
            path: '/dashboard',
            access: 'authenticated',
            meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
            components: [{ type: 'text', element: 'h2', content: 'Dashboard' }],
          },
        ],
      })

      // WHEN: an unauthenticated user navigates to the protected page
      const response = await page.goto('/dashboard')

      // THEN: the server should return 404 (not 403) to prevent information leakage
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-ACCESS-008: extended form require authenticated redirectTo works',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with extended access form { require: 'authenticated', redirectTo: '/login' }
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'profile',
            path: '/profile',
            access: { require: 'authenticated', redirectTo: '/login' },
            meta: { lang: 'en-US', title: 'Profile', description: 'Profile' },
            components: [{ type: 'text', element: 'h2', content: 'Profile' }],
          },
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Login' },
            components: [{ type: 'text', element: 'h2', content: 'Login' }],
          },
        ],
      })

      // WHEN: an unauthenticated user navigates to the protected profile page
      await page.goto('/profile')

      // THEN: the user should be redirected to the login page
      await expect(page).toHaveURL(/\/login/)
    }
  )

  test(
    'APP-PAGES-ACCESS-009: page with access authenticated requires auth to be configured',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page requiring authentication BUT no auth configured
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'dashboard',
            path: '/dashboard',
            access: 'authenticated',
            meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
            components: [{ type: 'text', element: 'h2', content: 'Dashboard' }],
          },
        ],
      })

      // WHEN: A user navigates to the protected dashboard page
      await page.goto('/dashboard')

      // THEN: The page should show an error indicating auth must be configured
      await expect(page.locator('body')).toContainText(/error|auth|configured/i)
    }
  )

  // ── Surface 3: Role-Based Access (APP-PAGES-ACCESS-010..014) ────────────

  test(
    'APP-PAGES-ACCESS-010: access admin restricts page to users with admin role',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page restricted to admin role with auth configured
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor' }],
        },
        pages: [
          {
            name: 'admin-panel',
            path: '/admin',
            access: ['admin'],
            meta: { lang: 'en-US', title: 'Admin', description: 'Admin panel' },
            components: [{ type: 'text', element: 'h2', content: 'Admin Panel' }],
          },
        ],
      })

      // WHEN: an unauthenticated user navigates to the admin page
      await page.goto('/admin')

      // THEN: the admin panel content should not be visible
      await expect(page.locator('h1:has-text("Admin Panel")')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-ACCESS-011: multiple roles use OR logic any matching role grants access',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page accessible to admin OR editor roles
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor' }],
        },
        pages: [
          {
            name: 'content-editor',
            path: '/editor',
            access: ['admin', 'editor'],
            meta: { lang: 'en-US', title: 'Editor', description: 'Content editor' },
            components: [{ type: 'text', element: 'h2', content: 'Content Editor' }],
          },
        ],
      })

      // WHEN: an unauthenticated user navigates to the editor page
      await page.goto('/editor')

      // THEN: the content editor should not be visible
      await expect(page.locator('h1:has-text("Content Editor")')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-ACCESS-012: unknown roles in access array return validation error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with an unknown role in the access array
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [],
        },
        pages: [
          {
            name: 'special',
            path: '/special',
            access: ['nonexistent-role'],
            meta: { lang: 'en-US', title: 'Special', description: 'Special' },
            components: [{ type: 'text', element: 'h2', content: 'Special' }],
          },
        ],
      })

      // WHEN: navigating to the page with an unknown role
      await page.goto('/special')

      // THEN: a validation error should be displayed for the unknown role
      await expect(page.locator('body')).toContainText(/error|invalid|unknown/i)
    }
  )

  test(
    'APP-PAGES-ACCESS-013: unauthorized users receive 404 not 403',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page restricted to admin role
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [],
        },
        pages: [
          {
            name: 'admin',
            path: '/admin',
            access: ['admin'],
            meta: { lang: 'en-US', title: 'Admin', description: 'Admin' },
            components: [{ type: 'text', element: 'h2', content: 'Admin' }],
          },
        ],
      })

      // WHEN: an unauthenticated user navigates to the admin page
      const response = await page.goto('/admin')

      // THEN: the server should return 404 (not 403) to prevent enumeration
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-ACCESS-014: role-based access requires auth to be configured in app schema',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with role-based access BUT no auth configured
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'admin',
            path: '/admin',
            access: ['admin'],
            meta: { lang: 'en-US', title: 'Admin', description: 'Admin' },
            components: [{ type: 'text', element: 'h2', content: 'Admin' }],
          },
        ],
      })

      // WHEN: A user navigates to the role-protected admin page
      await page.goto('/admin')

      // THEN: The page should show an error indicating auth must be configured
      await expect(page.locator('body')).toContainText(/error|auth|configured/i)
    }
  )

  test(
    'APP-PAGES-ACCESS-015: redirectTo sends only an anonymous visitor to sign in; a signed-in person without the role gets 404, never the redirect',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: an operator page for admins that sends visitors to sign in, and the sign-in page
      await startServerWithSchema({
        name: 'cloud-console',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'operator-waitlist',
            path: '/operator/waitlist',
            access: { require: ['admin'], redirectTo: '/sign-in' },
            meta: { lang: 'en-US', title: 'Waiting list', description: 'Waiting list review' },
            components: [{ type: 'text', element: 'h1', content: 'Waiting list' }],
          },
          {
            name: 'sign-in',
            path: '/sign-in',
            meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in' },
            components: [{ type: 'text', element: 'h1', content: 'Sign in' }],
          },
        ],
      })

      // WHEN (control): an anonymous visitor opens the operator page
      await page.goto('/operator/waitlist')

      // THEN: she is sent to sign in, with the page she wanted as the return path
      await expect(page).toHaveURL(/\/sign-in\?redirect=%2Foperator%2Fwaitlist$/)

      // WHEN (control): a page that does not exist is opened while signed in as a member
      await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
      const missing = await page.goto('/operator/no-such-page')
      expect(missing?.status()).toBe(404)

      // WHEN: the signed-in member opens the operator page
      const denied = await page.goto('/operator/waitlist')

      // THEN: he is answered exactly as for a missing page — 404, no redirect to
      // a sign-in he has already done, and nothing of the page
      expect(denied?.status()).toBe(404)
      await expect(page).toHaveURL(/\/operator\/waitlist$/)
      await expect(page.getByRole('heading', { name: 'Waiting list' })).toBeHidden()

      // WHEN (control): an admin opens it
      await signOut()
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      const allowed = await page.goto('/operator/waitlist')

      // THEN: the page is hers
      expect(allowed?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Waiting list' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCESS-016: the not-found page answering an unknown address is drawn for the signed-in reader, as on /404 itself',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an association whose not-found page offers a signed-in member the
      //        way back to her space, and a visitor the way to sign in
      await startServerWithSchema({
        name: 'association-portal',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
          },
          {
            name: 'not-found',
            path: '/404',
            meta: { lang: 'en-US', title: 'Page not found', description: 'Page not found' },
            components: [
              { type: 'text', element: 'h1', content: 'Page not found' },
              {
                type: 'text',
                element: 'p',
                content: 'Back to my space',
                visibility: { when: 'authenticated' },
              },
              {
                type: 'text',
                element: 'p',
                content: 'Sign in to the association',
                visibility: { when: 'unauthenticated' },
              },
              {
                type: 'text',
                element: 'p',
                content: 'Open the members register',
                visibility: { roles: ['admin'] },
              },
            ],
          },
        ],
      })

      // WHEN (control): an anonymous visitor opens an unknown address
      const anonymous = await page.goto('/events/autumn-fair')

      // THEN: the not-found page answers 404 with the visitor's version only
      expect(anonymous?.status()).toBe(404)
      await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
      await expect(page.getByText('Sign in to the association')).toBeVisible()
      await expect(page.getByText('Back to my space')).toBeHidden()
      await expect(page.getByText('Open the members register')).toBeHidden()

      // WHEN (control): the signed-in admin opens /404 directly
      await createAuthenticatedAdmin({ email: 'amara.diallo@example.com' })
      await page.goto('/404')

      // THEN: the page is drawn for her
      await expect(page.getByText('Back to my space')).toBeVisible()
      await expect(page.getByText('Open the members register')).toBeVisible()

      // WHEN: she opens an unknown address
      const missing = await page.goto('/events/autumn-fair')

      // THEN: the answer stays a 404, drawn for her exactly as /404 is
      expect(missing?.status()).toBe(404)
      await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
      await expect(page.getByText('Back to my space')).toBeVisible()
      await expect(page.getByText('Open the members register')).toBeVisible()
      await expect(page.getByText('Sign in to the association')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-ACCESS-017: redirectTo on a page read in French sends the visitor to the French sign-in page, keeping the French address to come back to',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a bilingual app whose submit page sends visitors to /apps/sign-in,
      //        a page published in English and in French
      await startServerWithSchema({
        name: 'makers-directory',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: { 'submit.title': 'Submit your app', 'signin.title': 'Sign in' },
            fr: { 'submit.title': 'Proposer votre app', 'signin.title': 'Se connecter' },
          },
        },
        pages: [
          {
            name: 'submit',
            path: { en: '/apps/submit', fr: '/apps/submit' },
            access: { require: 'authenticated', redirectTo: '/apps/sign-in' },
            meta: { title: '$t:submit.title' },
            components: [{ type: 'text', element: 'h1', content: '$t:submit.title' }],
          },
          {
            name: 'sign-in',
            path: { en: '/apps/sign-in', fr: '/apps/sign-in' },
            meta: { title: '$t:signin.title' },
            components: [{ type: 'text', element: 'h1', content: '$t:signin.title' }],
          },
        ],
      })

      // WHEN (control): a signed-out visitor opens the English submit page and
      //       follows where she is sent
      await page.goto('/en/apps/submit')

      // THEN: she lands on the English sign-in page, coming back to the English page
      await expect(page).toHaveURL(/\/en\/apps\/sign-in\?redirect=%2Fen%2Fapps%2Fsubmit$/)
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')

      // WHEN: a signed-out visitor opens the French submit page
      const french = await request.get('/fr/apps/submit', { maxRedirects: 0 })

      // THEN: she is sent straight to the French sign-in page, and the address
      //       she comes back to after signing in keeps its /fr prefix
      expect(french.status()).toBe(302)
      expect(french.headers()['location']).toBe('/fr/apps/sign-in?redirect=%2Ffr%2Fapps%2Fsubmit')

      // AND: in a browser she lands on the French sign-in page, never the English one
      await page.goto('/fr/apps/submit')
      await expect(page).toHaveURL(/\/fr\/apps\/sign-in\?redirect=%2Ffr%2Fapps%2Fsubmit$/)
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      await expect(page.getByRole('heading', { name: 'Se connecter' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-ACCESS-018: an admin-only page embedding an admin-only form opens for the app top role, and stays 404 for a lower custom role and a member',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
      executeQuery,
      signIn,
      signOut,
    }) => {
      // GIVEN: a field-service app whose highest role is `engineer` (level 80,
      //        the built-in admin's own level, so engineer is admin-equivalent),
      //        with a lower `dispatcher` role, and an admin-only page that embeds
      //        an admin-only form through `formRef`
      await startServerWithSchema({
        name: 'field-service',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [
            { name: 'engineer', level: 80 },
            { name: 'dispatcher', level: 40 },
          ],
        },
        tables: [
          {
            id: 1,
            name: 'site_notes',
            permissions: {
              read: ['admin'],
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
            },
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'site-note',
            title: 'Site note',
            access: { require: ['admin'], redirectTo: '/login' },
            submitTo: { table: 'site_notes' },
            fields: [{ kind: 'table-field', column: 'title', label: 'Note title' }],
          },
        ],
        pages: [
          {
            name: 'site-log',
            path: '/site-log',
            access: { require: ['admin'], redirectTo: '/login' },
            meta: { lang: 'en-US', title: 'Site log', description: 'Site log' },
            components: [
              { type: 'text', element: 'h2', content: 'Site log' },
              { type: 'form', formRef: 'site-note' },
            ],
          },
          {
            name: 'crew-board',
            path: '/crew-board',
            access: { require: 'authenticated', redirectTo: '/login' },
            meta: { lang: 'en-US', title: 'Crew board', description: 'Crew board' },
            components: [
              { type: 'text', element: 'h2', content: 'Crew board' },
              { type: 'form', formRef: 'site-note' },
            ],
          },
        ],
      })

      // WHEN: the engineer, the app's admin-equivalent role, opens the page
      await createAuthenticatedEngineer({
        email: 'ines.okafor@example.com',
        password: 'SecurePass123!',
        name: 'Ines Okafor',
      })
      const engineerPage = await page.goto('/site-log')

      // THEN: the page answers 200 and draws the embedded form
      expect(engineerPage?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Site log' })).toBeVisible()
      await expect(page.getByLabel('Note title')).toBeVisible()

      // AND: the form the page offers her accepts her submission
      const engineerSubmission = await request.post('/api/forms/site-note/submissions', {
        data: { title: 'Replaced the pump seal at bay 4' },
      })
      expect(engineerSubmission.status()).toBe(201)

      // AND: a page open to every signed-in reader draws the same form for her
      const engineerBoard = await page.goto('/crew-board')
      expect(engineerBoard?.status()).toBe(200)
      await expect(page.getByLabel('Note title')).toBeVisible()
      await signOut()

      // WHEN: a dispatcher, a custom role below the admin's level, opens the page
      const dispatcher = await createAuthenticatedUser({
        email: 'tomas.reyes@example.com',
        password: 'SecurePass123!',
        name: 'Tomas Reyes',
      })
      await executeQuery(`UPDATE auth.user SET role = 'dispatcher' WHERE id = $1`, [
        dispatcher.user.id,
      ])
      await signIn({ email: 'tomas.reyes@example.com', password: 'SecurePass123!' })
      const dispatcherPage = await page.goto('/site-log')

      // THEN: 404 (anti-enumeration): neither the page nor the form is disclosed
      // 404 OK: a role that is not admin-equivalent never learns the admin-only page exists
      expect(dispatcherPage?.status()).toBe(404)
      await expect(page.getByLabel('Note title')).toBeHidden()
      const dispatcherSubmission = await request.post('/api/forms/site-note/submissions', {
        // 404 OK: the admin-only form stays hidden from a lower custom role
        data: { title: 'Dispatched crew to bay 4' },
      })
      expect(dispatcherSubmission.status()).toBe(404)

      // AND: the page open to every signed-in reader 404s for him too, because the
      //      admin-only form it embeds is the gate he fails (the page's own gate admits him)
      // 404 OK: the embedded admin-only form is not disclosed through the page that places it
      const dispatcherBoard = await page.goto('/crew-board')
      expect(dispatcherBoard?.status()).toBe(404)
      await signOut()

      // WHEN: a plain member opens the page
      await createAuthenticatedMember({
        email: 'hana.sato@example.com',
        password: 'SecurePass123!',
        name: 'Hana Sato',
      })
      const memberPage = await page.goto('/site-log')

      // THEN: 404 as well
      // 404 OK: a member never learns the admin-only page exists
      expect(memberPage?.status()).toBe(404)
      await expect(page.getByLabel('Note title')).toBeHidden()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-ACCESS-PAGE-ACCESS-CONTROL-REGRESSION: full page access control workflow across public, authenticated, and role-gated surfaces',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      executeQuery,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      createAuthenticatedEngineer,
      signIn,
      request,
    }) => {
      test.setTimeout(180_000)

      // Cycles through four distinct server processes (public, auth,
      // auth-without-config, role-based) so auth/session state and validation
      // errors from one surface cannot leak into the next. Mirrors
      // APP-PAGES-ACCESS-PUBLISHING-REGRESSION's reset pattern.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Surface 1: Public pages (specs 001..004) ──────────────────────
      // No signOut() here: specs 001 + 002 boot servers WITHOUT auth, so
      // /api/auth/sign-out is not mounted. Specs 003 + 004 do mount auth,
      // but no prior session exists across reset boundaries so signOut is
      // a no-op anyway.

      await test.step('APP-PAGES-ACCESS-001: default to public when no access property', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home' },
              // The regression uses element: 'h1' so locator('h1') matches; the standalone @spec
              // uses 'h2'.
              components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('h1')).toContainText('Welcome')
      })

      await test.step('APP-PAGES-ACCESS-002: explicit access all behaves like omitting', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'about',
              path: '/about',
              access: 'all',
              meta: { lang: 'en-US', title: 'About', description: 'About' },
              // Use content + props.id rather than props.body so the span renders visible text.
              components: [
                {
                  type: 'text',
                  content: 'About us',
                  props: { id: 'about-content' },
                },
              ],
            },
          ],
        })
        await page.goto('/about')
        await expect(page.locator('#about-content')).toBeVisible()
      })

      await test.step('APP-PAGES-ACCESS-003: public pages do not require auth (even when auth configured)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home' },
              components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
            },
          ],
        })
        await signOut()
        await page.goto('/')
        await expect(page.locator('h1')).toContainText('Welcome')
      })

      await test.step('APP-PAGES-ACCESS-004: render correctly for anonymous visitors (status 200)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home' },
              components: [
                { type: 'text', element: 'h1', content: 'Welcome' },
                // Use content + props.id so the span renders visible text.
                {
                  type: 'text',
                  content: 'Public content',
                  props: { id: 'public-content' },
                },
              ],
            },
          ],
        })
        await signOut()
        const response = await page.goto('/')
        expect(response?.status()).toBe(200)
        await expect(page.locator('#public-content')).toBeVisible()
      })

      // ── Surface 2: Authenticated pages (specs 005..008) ───────────────

      await test.step('Setup: Authenticated pages surface', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              access: 'authenticated',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [{ type: 'text', element: 'h2', content: 'Dashboard' }],
            },
            {
              name: 'settings',
              path: '/settings',
              access: { require: 'authenticated', redirectTo: '/login' },
              meta: { lang: 'en-US', title: 'Settings', description: 'Settings' },
              components: [{ type: 'text', element: 'h2', content: 'Settings' }],
            },
            {
              name: 'profile',
              path: '/profile',
              access: { require: 'authenticated', redirectTo: '/login' },
              meta: { lang: 'en-US', title: 'Profile', description: 'Profile' },
              components: [{ type: 'text', element: 'h2', content: 'Profile' }],
            },
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Login' },
              components: [{ type: 'text', element: 'h2', content: 'Login' }],
            },
          ],
        })
      })

      await test.step('APP-PAGES-ACCESS-005: require login for authenticated pages', async () => {
        await signOut()
        await page.goto('/dashboard')
        await expect(page.locator('h1:has-text("Dashboard")')).toBeHidden()
      })

      await test.step('APP-PAGES-ACCESS-006: redirect unauthenticated users to redirectTo', async () => {
        await signOut()
        await page.goto('/settings')
        await expect(page).toHaveURL(/\/login/)
      })

      await test.step('APP-PAGES-ACCESS-007: unauthorized access returns 404 (not 403)', async () => {
        await signOut()
        const response = await page.goto('/dashboard')
        expect(response?.status()).toBe(404)
      })

      await test.step('APP-PAGES-ACCESS-008: extended form { require, redirectTo } works', async () => {
        await signOut()
        await page.goto('/profile')
        await expect(page).toHaveURL(/\/login/)
      })

      // ── Surface 3: Auth not configured (spec 009) ─────────────────────

      await test.step('APP-PAGES-ACCESS-009: access: authenticated requires auth config', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'dashboard',
              path: '/dashboard',
              access: 'authenticated',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Dashboard' },
              components: [{ type: 'text', element: 'h2', content: 'Dashboard' }],
            },
          ],
        })
        await page.goto('/dashboard')
        await expect(page.locator('body')).toContainText(/error|auth|configured/i)
      })

      // ── Surface 4: Role-based access (specs 010, 011, 013) ────────────

      await test.step('Setup: Role-restricted pages surface', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'editor' }],
          },
          pages: [
            {
              name: 'admin-panel',
              path: '/admin',
              access: ['admin'],
              meta: { lang: 'en-US', title: 'Admin', description: 'Admin panel' },
              components: [{ type: 'text', element: 'h2', content: 'Admin Panel' }],
            },
            {
              name: 'content-editor',
              path: '/editor',
              access: ['admin', 'editor'],
              meta: { lang: 'en-US', title: 'Editor', description: 'Content editor' },
              components: [{ type: 'text', element: 'h2', content: 'Content Editor' }],
            },
            {
              name: 'operator-waitlist',
              path: '/operator/waitlist',
              access: { require: ['admin'], redirectTo: '/sign-in' },
              meta: { lang: 'en-US', title: 'Waiting list', description: 'Waiting list review' },
              components: [{ type: 'text', element: 'h2', content: 'Waiting list' }],
            },
            {
              name: 'sign-in',
              path: '/sign-in',
              meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in' },
              components: [{ type: 'text', element: 'h2', content: 'Sign in' }],
            },
            {
              name: 'not-found',
              path: '/404',
              meta: { lang: 'en-US', title: 'Page not found', description: 'Page not found' },
              components: [
                { type: 'text', element: 'h1', content: 'Page not found' },
                {
                  type: 'text',
                  element: 'p',
                  content: 'Back to my space',
                  visibility: { when: 'authenticated' },
                },
                {
                  type: 'text',
                  element: 'p',
                  content: 'Sign in to the association',
                  visibility: { when: 'unauthenticated' },
                },
                {
                  type: 'text',
                  element: 'p',
                  content: 'Open the members register',
                  visibility: { roles: ['admin'] },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-ACCESS-010: admin-only page hidden from anonymous', async () => {
        await signOut()
        await page.goto('/admin')
        await expect(page.locator('h1:has-text("Admin Panel")')).toBeHidden()
      })

      await test.step('APP-PAGES-ACCESS-011: multiple roles use OR logic', async () => {
        await signOut()
        await page.goto('/editor')
        await expect(page.locator('h1:has-text("Content Editor")')).toBeHidden()
      })

      await test.step('APP-PAGES-ACCESS-013: role-gated unauthorized returns 404 (not 403)', async () => {
        await signOut()
        const response = await page.goto('/admin')
        expect(response?.status()).toBe(404)
      })

      await test.step('APP-PAGES-ACCESS-015: redirectTo sends only an anonymous visitor; a signed-in caller without the role gets 404', async () => {
        await signOut()
        await page.goto('/operator/waitlist')
        await expect(page).toHaveURL(/\/sign-in\?redirect=%2Foperator%2Fwaitlist$/)
        await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
        const denied = await page.goto('/operator/waitlist')
        expect(denied?.status()).toBe(404)
        await expect(page).toHaveURL(/\/operator\/waitlist$/)
        await signOut()
      })

      await test.step('APP-PAGES-ACCESS-016: the not-found page answering an unknown address is drawn for the signed-in reader', async () => {
        const anonymous = await page.goto('/events/autumn-fair')
        expect(anonymous?.status()).toBe(404)
        await expect(page.getByText('Sign in to the association')).toBeVisible()
        await expect(page.getByText('Back to my space')).toBeHidden()
        await createAuthenticatedAdmin({ email: 'amara.diallo@example.com' })
        const missing = await page.goto('/events/autumn-fair')
        expect(missing?.status()).toBe(404)
        await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
        await expect(page.getByText('Back to my space')).toBeVisible()
        await expect(page.getByText('Open the members register')).toBeVisible()
        await expect(page.getByText('Sign in to the association')).toBeHidden()
        await signOut()
      })

      // ── Surface 5: Role validation error (spec 012) ───────────────────

      await test.step('APP-PAGES-ACCESS-012: unknown roles in access array return validation error', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [],
          },
          pages: [
            {
              name: 'special',
              path: '/special',
              access: ['nonexistent-role'],
              meta: { lang: 'en-US', title: 'Special', description: 'Special' },
              components: [{ type: 'text', element: 'h2', content: 'Special' }],
            },
          ],
        })
        await page.goto('/special')
        await expect(page.locator('body')).toContainText(/error|invalid|unknown/i)
      })

      // ── Surface 6: Role-based access without auth configured (spec 014) ─

      await test.step('APP-PAGES-ACCESS-014: role-based access requires auth config', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'admin',
              path: '/admin',
              access: ['admin'],
              meta: { lang: 'en-US', title: 'Admin', description: 'Admin' },
              components: [{ type: 'text', element: 'h2', content: 'Admin' }],
            },
          ],
        })
        await page.goto('/admin')
        await expect(page.locator('body')).toContainText(/error|auth|configured/i)
      })

      // ── Surface 7: redirectTo in an app with languages (spec 017) ────────

      await test.step('APP-PAGES-ACCESS-017: redirectTo on a page read in French sends the visitor to the French sign-in page', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'makers-directory',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            translations: {
              en: { 'submit.title': 'Submit your app', 'signin.title': 'Sign in' },
              fr: { 'submit.title': 'Proposer votre app', 'signin.title': 'Se connecter' },
            },
          },
          pages: [
            {
              name: 'submit',
              path: { en: '/apps/submit', fr: '/apps/submit' },
              access: { require: 'authenticated', redirectTo: '/apps/sign-in' },
              meta: { title: '$t:submit.title' },
              components: [{ type: 'text', element: 'h1', content: '$t:submit.title' }],
            },
            {
              name: 'sign-in',
              path: { en: '/apps/sign-in', fr: '/apps/sign-in' },
              meta: { title: '$t:signin.title' },
              components: [{ type: 'text', element: 'h1', content: '$t:signin.title' }],
            },
          ],
        })
        const french = await request.get('/fr/apps/submit', { maxRedirects: 0 })
        expect(french.status()).toBe(302)
        expect(french.headers()['location']).toBe('/fr/apps/sign-in?redirect=%2Ffr%2Fapps%2Fsubmit')
        await page.goto('/fr/apps/submit')
        await expect(page).toHaveURL(/\/fr\/apps\/sign-in\?redirect=%2Ffr%2Fapps%2Fsubmit$/)
        await expect(page.getByRole('heading', { name: 'Se connecter' })).toBeVisible()
      })

      await test.step('APP-PAGES-ACCESS-018: an admin-only page embedding an admin-only form opens for the app top role, and stays 404 for a lower custom role and a member', async () => {
        await signOut()
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'field-service',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [
              { name: 'engineer', level: 80 },
              { name: 'dispatcher', level: 40 },
            ],
          },
          tables: [
            {
              id: 1,
              name: 'site_notes',
              permissions: {
                read: ['admin'],
                create: ['admin'],
                update: ['admin'],
                delete: ['admin'],
              },
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'site-note',
              title: 'Site note',
              access: { require: ['admin'], redirectTo: '/login' },
              submitTo: { table: 'site_notes' },
              fields: [{ kind: 'table-field', column: 'title', label: 'Note title' }],
            },
          ],
          pages: [
            {
              name: 'site-log',
              path: '/site-log',
              access: { require: ['admin'], redirectTo: '/login' },
              meta: { lang: 'en-US', title: 'Site log', description: 'Site log' },
              components: [
                { type: 'text', element: 'h2', content: 'Site log' },
                { type: 'form', formRef: 'site-note' },
              ],
            },
            {
              name: 'crew-board',
              path: '/crew-board',
              access: { require: 'authenticated', redirectTo: '/login' },
              meta: { lang: 'en-US', title: 'Crew board', description: 'Crew board' },
              components: [
                { type: 'text', element: 'h2', content: 'Crew board' },
                { type: 'form', formRef: 'site-note' },
              ],
            },
          ],
        })
        await createAuthenticatedEngineer({
          email: 'ines.okafor@example.com',
          password: 'SecurePass123!',
          name: 'Ines Okafor',
        })
        const engineerPage = await page.goto('/site-log')
        expect(engineerPage?.status()).toBe(200)
        await expect(page.getByLabel('Note title')).toBeVisible()
        const engineerSubmission = await request.post('/api/forms/site-note/submissions', {
          data: { title: 'Replaced the pump seal at bay 4' },
        })
        expect(engineerSubmission.status()).toBe(201)
        expect((await page.goto('/crew-board'))?.status()).toBe(200)
        await expect(page.getByLabel('Note title')).toBeVisible()
        await signOut()
        const dispatcher = await createAuthenticatedUser({
          email: 'tomas.reyes@example.com',
          password: 'SecurePass123!',
          name: 'Tomas Reyes',
        })
        await executeQuery(`UPDATE auth.user SET role = 'dispatcher' WHERE id = $1`, [
          dispatcher.user.id,
        ])
        await signIn({ email: 'tomas.reyes@example.com', password: 'SecurePass123!' })
        // 404 OK: a role that is not admin-equivalent never learns the admin-only page exists
        expect((await page.goto('/site-log'))?.status()).toBe(404)
        const dispatcherSubmission = await request.post('/api/forms/site-note/submissions', {
          // 404 OK: the admin-only form stays hidden from a lower custom role
          data: { title: 'Dispatched crew to bay 4' },
        })
        expect(dispatcherSubmission.status()).toBe(404)
        // 404 OK: the embedded admin-only form 404s a page whose own gate admits him
        expect((await page.goto('/crew-board'))?.status()).toBe(404)
        await signOut()
        await createAuthenticatedMember({
          email: 'hana.sato@example.com',
          password: 'SecurePass123!',
          name: 'Hana Sato',
        })
        // 404 OK: a member never learns the admin-only page exists
        expect((await page.goto('/site-log'))?.status()).toBe(404)
      })
    }
  )
})
