/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateSync } from 'otplib'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Staff intranet used by the gated-content exclusion criteria
 * (APP-PAGES-AUTH-024..028). One page, one block per gate, each carrying a
 * sentence distinctive enough to search the raw HTML for.
 */
const INTRANET_TEXT = {
  canteen: 'Canteen menu for the week of 6 October',
  salaryReview: 'Salary review calendar: pay bands close on 14 November',
  boardMinutes: 'Board minutes draft: acquisition of Harbour Freight',
  pressEmbargo: 'Press embargo: product launch announced on 3 December',
  leaveBalance: 'Your remaining leave balance for this year',
  signInHint: 'Sign in with your Northwind account to see team news',
} as const

const INTRANET_APP = {
  name: 'northwind-intranet',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    // `engineer` is the highest level the app declares, which makes it the
    // unrestricted (administrator-equivalent) role — see APP-PAGES-AUTH-028.
    roles: [{ name: 'engineer', level: 90 }],
    groups: [{ name: 'communications' }],
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Northwind intranet', description: 'Staff intranet' },
      components: [
        { type: 'text', element: 'h1', content: 'Northwind staff intranet' },
        { type: 'text', content: INTRANET_TEXT.canteen, props: { id: 'canteen-menu' } },
        {
          type: 'text',
          content: INTRANET_TEXT.salaryReview,
          props: { id: 'salary-review', visibility: { roles: ['admin'] } },
        },
        {
          type: 'container',
          element: 'section',
          children: [
            { type: 'text', element: 'h2', content: 'Leadership' },
            {
              type: 'text',
              content: INTRANET_TEXT.boardMinutes,
              props: { id: 'board-minutes', visibility: { roles: ['admin'] } },
            },
          ],
        },
        {
          type: 'text',
          content: INTRANET_TEXT.pressEmbargo,
          props: { id: 'press-embargo', visibility: { roles: ['group:communications'] } },
        },
        {
          type: 'text',
          content: INTRANET_TEXT.leaveBalance,
          props: { id: 'leave-balance', visibility: { when: 'authenticated' } },
        },
        {
          type: 'text',
          content: INTRANET_TEXT.signInHint,
          props: { id: 'sign-in-hint', visibility: { when: 'unauthenticated' } },
        },
      ],
    },
  ],
} as const

/**
 * Client portal whose ONLY way in is a magic link — the sign-in form must ask
 * for an email address and nothing else (APP-PAGES-AUTH-029).
 */
const MAGIC_LINK_PORTAL_APP = {
  name: 'lumen-client-portal',
  auth: { strategies: [{ type: 'magicLink' }] },
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the client portal' },
      components: [
        { type: 'text', element: 'h1', content: 'Sign in to Lumen' },
        {
          type: 'form',
          props: { id: 'magic-link-form' },
          action: { type: 'auth', method: 'login', strategy: 'magicLink' },
        },
      ],
    },
  ],
} as const

/**
 * Same portal once it also accepts passwords: one page, one form per strategy,
 * each declaring its own (APP-PAGES-AUTH-030, -031).
 */
const DUAL_STRATEGY_PORTAL_APP = {
  name: 'lumen-client-portal',
  auth: { strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the client portal' },
      components: [
        { type: 'text', element: 'h1', content: 'Sign in to Lumen' },
        {
          type: 'form',
          props: { id: 'magic-link-form' },
          action: { type: 'auth', method: 'login', strategy: 'magicLink' },
        },
        {
          type: 'form',
          props: { id: 'password-form' },
          action: { type: 'auth', method: 'login', strategy: 'email' },
        },
      ],
    },
  ],
} as const

/**
 * A bindery's security page whose blocks are gated on the reader's own two-step
 * state (APP-PAGES-AUTH-035): a yes/no session field compared with a boolean,
 * and one block compared with the STRING `'true'`, which must match no one.
 */
const TWO_STEP_TEXT = {
  protectedNote: 'An authenticator app is protecting your account.',
  unprotectedNote: 'Add a code from your phone after your password.',
  stringTrue: 'This sentence is gated on the string true',
} as const

const TWO_STEP_SECURITY_APP = {
  name: 'atelier-marceau-security',
  auth: { strategies: [{ type: 'emailAndPassword' }], twoFactor: true },
  pages: [
    {
      name: 'security',
      path: '/security',
      meta: { lang: 'en-GB', title: 'Security', description: 'Your account security' },
      components: [
        { type: 'text', element: 'h1', content: 'Security' },
        {
          type: 'text',
          content: TWO_STEP_TEXT.protectedNote,
          visibility: {
            condition: { field: '$user.twoFactorEnabled', operator: 'eq', value: true },
          },
        },
        {
          type: 'text',
          content: TWO_STEP_TEXT.unprotectedNote,
          visibility: {
            condition: { field: '$user.twoFactorEnabled', operator: 'eq', value: false },
          },
        },
        {
          type: 'text',
          content: TWO_STEP_TEXT.stringTrue,
          visibility: {
            condition: { field: '$user.twoFactorEnabled', operator: 'eq', value: 'true' },
          },
        },
      ],
    },
  ],
} as const

/** How many password inputs the markup carries, counted in the raw HTML. */
const countPasswordInputs = (html: string): number =>
  (html.match(/<input[^>]*type="password"/g) ?? []).length

/** The raw HTML the server answers `path` with, for the current session. */
const readServedHtml = async (page: Page, path: string): Promise<string> => {
  const response = await page.request.get(path)
  expect(response.status()).toBe(200)
  return response.text()
}

/**
 * A sign-in page whose success lands on a page only a signed-in reader may
 * open (APP-PAGES-AUTH-033) — reaching `/dashboard` is the proof a session exists.
 */
const SIGN_IN_WITH_DASHBOARD_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'login',
      path: '/login',
      meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
      components: [
        {
          type: 'form',
          props: { id: 'login-form' },
          action: {
            type: 'auth',
            method: 'login',
            strategy: 'email',
            onSuccess: { navigate: '/dashboard' },
          },
        },
      ],
    },
    {
      name: 'dashboard',
      path: '/dashboard',
      access: 'authenticated',
      meta: { lang: 'en-US', title: 'Dashboard', description: 'Your dashboard' },
      components: [{ type: 'text', element: 'h1', content: 'Welcome to Dashboard' }],
    },
  ],
} as const

/**
 * Press where a button is drawn, as a person would — whether or not the page
 * considers it ready. A locator click would wait for the button to be enabled,
 * which is exactly the state under test.
 */
async function pressAt(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox()
  expect(box, 'the button is drawn on the page').not.toBeNull()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
}

/**
 * Give a submit the moment it needs to leave the page, if it is going to. A
 * mouse press or a key press does not wait for the navigation it starts, so an address read
 * straight after it would be read BEFORE any navigation lands — an absence that proves nothing.
 */
async function settleAfterSubmit(page: Page): Promise<void> {
  await page
    .waitForEvent('framenavigated', {
      predicate: (frame) => frame === page.mainFrame(),
      timeout: 2000,
    })
    .catch(() => undefined)
  await page.waitForLoadState('load')
}

/**
 * Every script the page serves. Aborting them models a browser that has the
 * page but has not run its scripts yet, as on a slow connection.
 */
const PAGE_SCRIPT_PATTERN = /\/assets\/.*\.js(\?|$)/

/** Every request, from now on, whose URL contains `needle`. */
const requestsNaming = (page: Page, needle: string): (() => readonly string[]) => {
  const urls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes(needle)) urls.push(`${request.method()} ${request.url()}`)
  })
  return () => urls
}

/**
 * Adds `userId` to the team backing the named group, as the signed-in
 * organisation owner, and ASSERTS each call — a silently failed grant would
 * otherwise be blamed on the gate under test.
 */
const expectTeamMembershipGranted = async (
  page: Page,
  groupName: string,
  userId: string
): Promise<void> => {
  const listTeams = await page.request.get('/api/auth/organization/list-teams')
  expect(listTeams.status()).toBe(200)
  const teams = (await listTeams.json()) as {
    readonly teams: ReadonlyArray<{ readonly id: string; readonly name: string }>
  }
  const teamId = teams.teams.find((team) => team.name === groupName)?.id
  expect(teamId).toBeDefined()
  const addMember = await page.request.post('/api/auth/organization/add-team-member', {
    data: { teamId, userId },
  })
  expect(addMember.ok()).toBe(true)
}

/**
 * E2E Tests for Auth Components (Pages)
 *
 * Source: docs/user-stories/as-developer/pages/auth-components.md
 * User Story: US-PAGES-AUTH-COMPONENTS
 *
 * Five features: the login form, the signup form, OAuth social login, session-aware visibility and
 * password reset.
 */

// ── No alert region at rest ─────────────────────────────────────
//
// Some screen readers announce a live region present at load, so the sign-in form carries no
// `role="alert"` node at rest, in the server markup or once the island has mounted: the summary
// "Please fix the following errors:" is inserted when a submit is refused, and only then, as the
// result banner is.

const signInPage = {
  name: 'harbour-crew-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      name: 'sign-in',
      path: '/sign-in',
      meta: { lang: 'en-GB', title: 'Sign in', description: 'Sign in to the crew rota' },
      components: [
        {
          type: 'form',
          props: { id: 'sign-in-form' },
          action: { type: 'auth' as const, method: 'login', strategy: 'email' },
        },
      ],
    },
  ],
}

const SUMMARY_SENTENCE = 'Please fix the following errors:'

test.describe('US-PAGES-AUTH-COMPONENTS: Authentication Page Components', () => {
  // ============================================================================
  // Sub-story: Login Form (APP-PAGES-AUTH-001..005)
  // ============================================================================

  test.describe('Login Form', () => {
    test(
      'APP-PAGES-AUTH-001: action type auth method login strategy email renders login form',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a form action of type auth, method login, strategy email
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'login-form' },
                  action: { type: 'auth', method: 'login', strategy: 'email' },
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the login page
        await page.goto('/login')

        // THEN: the login form should be visible with email and password inputs
        const form = page.locator('#login-form')
        await expect(form).toBeVisible()
        await expect(form.locator('input[type="email"]')).toBeVisible()
        await expect(form.locator('input[type="password"]')).toBeVisible()
        await expect(form.locator('button[type="submit"]')).toBeVisible()
      }
    )

    test(
      'APP-PAGES-AUTH-002: login form validates email and password before submission',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a login form page
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'login-form' },
                  action: { type: 'auth', method: 'login', strategy: 'email' },
                },
              ],
            },
          ],
        })

        // WHEN: submitting the form without filling any fields
        await page.goto('/login')
        await page.locator('#login-form button[type="submit"]').click()

        // THEN: validation errors should be displayed
        await expect(page.locator('#login-form')).toContainText(/required|invalid|email/i)
      }
    )

    test(
      'APP-PAGES-AUTH-003: invalid credentials display error message',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a login form page
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'login-form' },
                  action: { type: 'auth', method: 'login', strategy: 'email' },
                },
              ],
            },
          ],
        })

        // WHEN: filling in wrong credentials and submitting
        await page.goto('/login')
        await page.locator('#login-form input[type="email"]').fill('wrong@example.com')
        await page.locator('#login-form input[type="password"]').fill('wrongpassword123')
        await page.locator('#login-form button[type="submit"]').click()

        // THEN: an error message should be displayed
        await expect(page.locator('#login-form')).toContainText(/invalid|incorrect|failed/i)
      }
    )

    test(
      'APP-PAGES-AUTH-004: successful login redirects to onSuccess redirect path',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, signUp, executeQuery }) => {
        // GIVEN: a login form with onSuccess redirect, a dashboard page, and a registered user
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'login-form' },
                  action: {
                    type: 'auth',
                    method: 'login',
                    strategy: 'email',
                    onSuccess: { navigate: '/dashboard' },
                  },
                },
              ],
            },
            {
              name: 'dashboard',
              path: '/dashboard',
              access: 'authenticated',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Your dashboard' },
              components: [{ type: 'text', element: 'h1', content: 'Welcome to Dashboard' }],
            },
          ],
        })
        await signUp({
          email: 'user@example.com',
          password: 'validpassword123',
          name: 'Test User',
        })

        // WHEN: filling valid credentials and submitting
        await page.goto('/login')
        await page.locator('#login-form input[type="email"]').fill('user@example.com')
        await page.locator('#login-form input[type="password"]').fill('validpassword123')
        await page.locator('#login-form button[type="submit"]').click()

        // THEN: the user should be redirected to the dashboard
        await expect(page).toHaveURL(/\/dashboard/)
        await expect(page.locator('h1')).toContainText('Welcome to Dashboard')

        // AND: a session record should exist in the auth.session table
        const result = await executeQuery(
          'SELECT * FROM auth.session WHERE "user_id" IN (SELECT id FROM auth."user" WHERE email = \'user@example.com\')'
        )
        expect(result.rows.length).toBeGreaterThanOrEqual(1)
      }
    )

    test(
      'APP-PAGES-AUTH-005: login form requires auth strategies to include email',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a login form page WITHOUT auth configured
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'login-form' },
                  action: { type: 'auth', method: 'login', strategy: 'email' },
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the login page
        await page.goto('/login')

        // THEN: the login form should not be rendered (auth not configured)
        await expect(page.locator('#login-form')).toBeHidden()
      }
    )

    test(
      'APP-PAGES-AUTH-033: a sign-in submitted before the page scripts have run never puts the password in the address, and signs in once they run',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, signUp }) => {
        // GIVEN: a sign-in page and a registered reader, whose browser has the
        // page but has not run its scripts yet — a slow connection or a blocked
        // asset. Until the form is wired it must refuse a submit, so that the browser's own
        // fallback, a GET to the page's address, never carries what was typed.
        await startServerWithSchema(SIGN_IN_WITH_DASHBOARD_APP)
        await signUp({ email: 'user@example.com', password: 'validpassword123', name: 'Test User' })
        await page.context().clearCookies()
        const leaked = requestsNaming(page, 'validpassword123')
        await page.route(PAGE_SCRIPT_PATTERN, (route) => route.abort())
        await page.goto('/login')

        const password = page.locator('#login-form input[type="password"]')
        const submit = page.locator('#login-form button[type="submit"]')
        await page.locator('#login-form input[type="email"]').fill('user@example.com')
        await password.fill('validpassword123')

        // WHEN: the reader presses the sign-in button
        await pressAt(page, submit)
        await settleAfterSubmit(page)

        // THEN: the address carries neither the email nor the password
        expect(new URL(page.url()).search).toBe('')

        // WHEN: they press Enter in the password box instead
        await password.press('Enter')
        await settleAfterSubmit(page)

        // THEN: still nothing in the address, and no request of any kind named
        // the password
        expect(new URL(page.url()).search).toBe('')
        expect(leaked()).toEqual([])

        // AND: the form shows it cannot be sent yet: a POST form whose submit
        // is disabled
        await expect(page.locator('#login-form')).toHaveAttribute('method', /^post$/i)
        await expect(submit).toBeDisabled()

        // WHEN (control): the scripts arrive and the reader signs in again
        await page.unroute(PAGE_SCRIPT_PATTERN)
        await page.goto('/login')
        await page.locator('#login-form input[type="email"]').fill('user@example.com')
        await password.fill('validpassword123')
        await submit.click()

        // THEN: the sign-in works and lands on the page only a signed-in reader
        // may open — the guard above is a wait, not a lock
        await expect(page).toHaveURL(/\/dashboard/)
        await expect(page.locator('h1')).toContainText('Welcome to Dashboard')
      }
    )

    test(
      'APP-PAGES-AUTH-034: a social sign-in pressed before the page scripts have run is a waiting POST form, and can be pressed once they run',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a sign-in page with a social sign-in for Google, opened by a
        // browser that has the page but has not run its scripts yet. The social
        // sign-in answers JSON, which only the island reads, so before it mounts
        // the control can only wait.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'oauth', providers: ['google'] }] },
            pages: [
              {
                name: 'login',
                path: '/login',
                meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
                components: [
                  {
                    type: 'form',
                    props: { id: 'oauth-form' },
                    action: {
                      type: 'auth',
                      method: 'login',
                      strategy: 'oauth',
                      provider: 'google',
                    },
                  },
                ],
              },
            ],
          },
          {
            env: {
              GOOGLE_CLIENT_ID: 'test-google-client-id',
              GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
            },
          }
        )
        await page.route(PAGE_SCRIPT_PATTERN, (route) => route.abort())
        await page.goto('/login')
        const control = page.locator('#oauth-form [data-oauth-provider="google"]')

        // WHEN: the reader presses it
        await pressAt(page, control)
        await settleAfterSubmit(page)

        // THEN: the page does not submit itself by GET, and the form shows it
        // is waiting: a POST form whose button is disabled
        expect(new URL(page.url()).pathname).toBe('/login')
        expect(new URL(page.url()).search).toBe('')
        await expect(page.locator('#oauth-form')).toHaveAttribute('method', /^post$/i)
        await expect(control).toBeDisabled()

        // WHEN (control): the scripts arrive
        await page.unroute(PAGE_SCRIPT_PATTERN)
        await page.goto('/login')

        // THEN: the button can be pressed — the wait is a wait, not a lock
        await expect(control).toBeEnabled()
      }
    )
  })

  // ============================================================================
  // Sub-story: Signup Form (APP-PAGES-AUTH-006..010)
  // ============================================================================

  test.describe('Signup Form', () => {
    test(
      'APP-PAGES-AUTH-006: action type auth method signup strategy email renders signup form',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a form action of type auth, method signup, strategy email
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'signup',
              path: '/signup',
              meta: { lang: 'en-US', title: 'Sign Up', description: 'Create a new account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'signup-form' },
                  action: { type: 'auth', method: 'signup', strategy: 'email' },
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the signup page
        await page.goto('/signup')

        // THEN: the signup form should be visible with email and password inputs
        const form = page.locator('#signup-form')
        await expect(form).toBeVisible()
        await expect(form.locator('input[type="email"]')).toBeVisible()
        await expect(form.locator('input[type="password"]')).toBeVisible()
        await expect(form.locator('button[type="submit"]')).toBeVisible()
      }
    )

    test(
      'APP-PAGES-AUTH-007: signup form validates email and password before submission',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a signup form page
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'signup',
              path: '/signup',
              meta: { lang: 'en-US', title: 'Sign Up', description: 'Create a new account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'signup-form' },
                  action: { type: 'auth', method: 'signup', strategy: 'email' },
                },
              ],
            },
          ],
        })

        // WHEN: submitting the form without filling any fields
        await page.goto('/signup')
        await page.locator('#signup-form button[type="submit"]').click()

        // THEN: validation errors should be displayed
        await expect(page.locator('#signup-form')).toContainText(/required|invalid|email/i)
      }
    )

    test(
      'APP-PAGES-AUTH-008: successful signup creates a new user account and redirects',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: a signup form with onSuccess redirect to a welcome page
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'signup',
              path: '/signup',
              meta: { lang: 'en-US', title: 'Sign Up', description: 'Create a new account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'signup-form' },
                  action: {
                    type: 'auth',
                    method: 'signup',
                    strategy: 'email',
                    onSuccess: { navigate: '/welcome' },
                  },
                },
              ],
            },
            {
              name: 'welcome',
              path: '/welcome',
              access: 'authenticated',
              meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome to the app' },
              components: [{ type: 'text', element: 'h1', content: 'Welcome to the App' }],
            },
          ],
        })

        // WHEN: filling valid details and submitting the signup form
        await page.goto('/signup')
        await page.locator('#signup-form input[type="email"]').fill('newuser@example.com')
        await page.locator('#signup-form input[type="password"]').fill('securePassword123')
        await page.locator('#signup-form button[type="submit"]').click()

        // THEN: the user should be redirected to the welcome page
        await expect(page).toHaveURL(/\/welcome/)
        await expect(page.locator('h1')).toContainText('Welcome to the App')

        // AND: the user record should exist in the auth.user table
        const result = await executeQuery(
          'SELECT * FROM auth."user" WHERE email = \'newuser@example.com\''
        )
        expect(result.rows).toHaveLength(1)
      }
    )

    test(
      'APP-PAGES-AUTH-009: password requirements are validated on signup',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a signup form page
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'signup',
              path: '/signup',
              meta: { lang: 'en-US', title: 'Sign Up', description: 'Create a new account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'signup-form' },
                  action: { type: 'auth', method: 'signup', strategy: 'email' },
                },
              ],
            },
          ],
        })

        // WHEN: filling a short password and submitting
        await page.goto('/signup')
        await page.locator('#signup-form input[type="email"]').fill('newuser@example.com')
        await page.locator('#signup-form input[type="password"]').fill('short')
        await page.locator('#signup-form button[type="submit"]').click()

        // THEN: a password validation error should be displayed
        await expect(page.locator('#signup-form')).toContainText(
          /password|characters|length|short/i
        )
      }
    )

    test(
      'APP-PAGES-AUTH-010: signup form requires auth strategies to include email',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a signup form page WITHOUT auth configured
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'signup',
              path: '/signup',
              meta: { lang: 'en-US', title: 'Sign Up', description: 'Create a new account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'signup-form' },
                  action: { type: 'auth', method: 'signup', strategy: 'email' },
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the signup page
        await page.goto('/signup')

        // THEN: the signup form should not be rendered (auth not configured)
        await expect(page.locator('#signup-form')).toBeHidden()
      }
    )
  })

  // ============================================================================
  // Sub-story: OAuth Social Login (APP-PAGES-AUTH-011..013, 023)
  // ============================================================================

  test.describe('OAuth Social Login', () => {
    test(
      'APP-PAGES-AUTH-011: OAuth control starts Better Auth social sign-in with a POST',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a login page carrying an OAuth sign-in control for Google.
        //
        // The provider credentials are injected because Better Auth REFUSES to
        // build an authorization URL without them. They never reach Google: the authorize
        // navigation is stubbed at the network boundary below, so this spec makes no outbound
        // request.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }, { type: 'oauth', providers: ['google'] }],
            },
            pages: [
              {
                name: 'login',
                path: '/login',
                meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
                components: [
                  {
                    type: 'form',
                    props: { id: 'login-form' },
                    action: {
                      type: 'auth',
                      method: 'login',
                      strategy: 'oauth',
                      provider: 'google',
                      onSuccess: { navigate: '/dashboard' },
                    },
                  },
                ],
              },
            ],
          },
          {
            env: {
              GOOGLE_CLIENT_ID: 'test-google-client-id',
              GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
            },
          }
        )

        // The provider is the one hop this spec must NOT actually take: the
        // authorize URL is a real accounts.google.com address, so letting the
        // navigation through would put every run at the mercy of outbound
        // network. Fulfilled with a stub, which doubles as the recorder for the
        // URL the browser was actually handed.
        const authorizeUrls: string[] = []
        await page.route('https://accounts.google.com/**', async (route) => {
          authorizeUrls.push(route.request().url())
          await route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: '<html><body><h1>provider stub</h1></body></html>',
          })
        })

        // Every sign-in request the browser makes, recorded — so the THEN can
        // assert what DID happen and, just as load-bearing, what did not.
        const signInUrls: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/auth/sign-in/')) signInUrls.push(request.url())
        })

        await page.goto('/login')

        // Located by the provider handle rather than by tag: this test is about
        // what the control DOES, and must not also depend on which element
        // carries it — APP-PAGES-AUTH-023 owns the element and its paint.
        const control = page.locator('#login-form [data-oauth-provider="google"]')
        await expect(control).toBeVisible()

        // WHEN: the reader activates it
        const socialSignIn = page.waitForRequest(
          (request) =>
            request.url().includes('/api/auth/sign-in/social') && request.method() === 'POST'
        )
        await control.click()

        // THEN: the browser issued Better Auth's social sign-in POST, carrying
        // the provider in the body.
        const request = await socialSignIn
        expect(JSON.parse(request.postData() ?? '{}')).toMatchObject({ provider: 'google' })

        // THEN: and the server ANSWERED it. Asserting the request alone would
        // pass on a 404.
        const response = await request.response()
        expect(response?.status()).toBe(200)

        // THEN: the answer sends the reader to the provider, with a redirect_uri
        // that comes back to THIS app's callback — the hop that makes the round
        // trip returnable at all.
        await expect.poll(() => authorizeUrls.length).toBe(1)
        const authorize = new URL(authorizeUrls[0] ?? '')
        expect(authorize.origin).toBe('https://accounts.google.com')
        expect(authorize.searchParams.get('client_id')).toBe('test-google-client-id')
        expect(authorize.searchParams.get('redirect_uri')).toContain('/api/auth/callback/google')

        // THEN: no GET is issued to a `/sign-in/:provider` address. Better Auth declares no such
        // route — every `/sign-in/*` endpoint it exposes is a literal path. The POST assertions
        // above are this absence's positive control: they prove the click did reach the
        // network, so an empty list here does not mean that nothing happened.
        expect(signInUrls.filter((url) => url.includes('/api/auth/sign-in/google'))).toEqual([])
      }
    )

    test(
      'APP-PAGES-AUTH-012: onSuccess navigate rides the social sign-in as its callbackURL',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: one page carrying TWO Google controls — one declaring an
        // onSuccess destination, one declaring none. The second is the CONTROL:
        // "the first posts /dashboard" would also pass on an implementation that
        // posted /dashboard unconditionally, so a sibling that must NOT carry it
        // is what makes the assertion discriminate the CONFIGURED value.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'oauth', providers: ['google'] }] },
            pages: [
              {
                name: 'login',
                path: '/login',
                meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
                components: [
                  {
                    type: 'form',
                    props: { id: 'redirecting-oauth-form' },
                    action: {
                      type: 'auth',
                      method: 'login',
                      strategy: 'oauth',
                      provider: 'google',
                      onSuccess: { navigate: '/dashboard' },
                    },
                  },
                  {
                    type: 'form',
                    props: { id: 'plain-oauth-form' },
                    action: {
                      type: 'auth',
                      method: 'login',
                      strategy: 'oauth',
                      provider: 'google',
                    },
                  },
                ],
              },
              {
                name: 'dashboard',
                path: '/dashboard',
                access: 'authenticated',
                meta: { lang: 'en-US', title: 'Dashboard', description: 'Your dashboard' },
                components: [{ type: 'text', element: 'h2', content: 'Welcome Back' }],
              },
            ],
          },
          {
            env: {
              GOOGLE_CLIENT_ID: 'test-google-client-id',
              GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
            },
          }
        )

        await page.route('https://accounts.google.com/**', (route) =>
          route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: '<html><body><h1>provider stub</h1></body></html>',
          })
        )

        /**
         * Activate one control and read back the callbackURL it submitted.
         *
         * Returning only once the provider has been reached is what makes this
         * callable TWICE. The POST resolving says nothing about the island
         * having acted on the authorize URL that came back, so without the wait
         * the redirect is still in flight when the second call navigates to
         * `/login` — and it then lands on top of it, leaving the second control
         * to be looked for on the provider stub.
         */
        const submittedCallbackUrl = async (formId: string): Promise<string | undefined> => {
          await page.goto('/login')
          const socialSignIn = page.waitForRequest(
            (request) =>
              request.url().includes('/api/auth/sign-in/social') && request.method() === 'POST'
          )
          await page.locator(`#${formId} [data-oauth-provider="google"]`).click()
          const body = JSON.parse((await socialSignIn).postData() ?? '{}') as {
            readonly callbackURL?: string
          }
          await expect(page).toHaveURL(/accounts\.google\.com/)
          return body.callbackURL
        }

        await page.goto('/login')

        // THEN: the destination is not carried by a `data-redirect` attribute: it has to survive a
        // round trip to the provider, and markup on a form nobody submits cannot. Visibility first,
        // so this absence is not passing on a missing element.
        await expect(page.locator('#redirecting-oauth-form')).toBeVisible()
        await expect(page.locator('#redirecting-oauth-form')).not.toHaveAttribute(
          'data-redirect',
          /.*/
        )

        // WHEN/THEN: the declared destination is what Better Auth is handed as
        // the round-trip callback — the field it stores against the OAuth state
        // and redirects to once the provider comes back.
        //
        // This asserts the destination is HANDED OVER, not that the reader lands on it, because the
        // landing needs a completed round trip and that is out of reach here — Better Auth's
        // built-in providers hardcode their token endpoint (no `ProviderOptions` field overrides
        // it), so the code-for-token exchange is a SERVER-side fetch to oauth2.googleapis.com that
        // no browser-level route can intercept. Closing that needs a provider fixture the suite
        // does not have; see the "OAuth post-login destination" section of the user story.
        expect(await submittedCallbackUrl('redirecting-oauth-form')).toBe('/dashboard')

        // THEN (control): the control declaring no onSuccess does not claim that
        // destination — so the assertion above tracks the config, not a constant.
        expect(await submittedCallbackUrl('plain-oauth-form')).not.toBe('/dashboard')
      }
    )

    test(
      'APP-PAGES-AUTH-013: OAuth login requires matching provider in auth strategies',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with OAuth login but NO matching provider in auth strategies
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'oauth-form' },
                  action: {
                    type: 'auth',
                    method: 'login',
                    strategy: 'oauth',
                    provider: 'google',
                  },
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the login page
        await page.goto('/login')

        // THEN: the OAuth form should not be rendered (provider not configured)
        await expect(page.locator('#oauth-form')).toBeHidden()
      }
    )

    test(
      'APP-PAGES-AUTH-023: OAuth sign-in renders one painted button, never a nested control',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: one page carrying BOTH an email login form (whose submit is a
        // real <button>) and an OAuth sign-in form for the same provider. The
        // email form is the CONTROL: every "the OAuth form has no button" and
        // "the OAuth control is painted" assertion below would also pass on a
        // page that failed to render, or whose stylesheet never loaded — so a
        // sibling that MUST have a painted button proves those absences are
        // discriminating rather than vacuous.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }, { type: 'oauth', providers: ['google'] }],
            },
            pages: [
              {
                name: 'login',
                path: '/login',
                meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
                components: [
                  {
                    type: 'form',
                    props: { id: 'email-login-form' },
                    action: { type: 'auth', method: 'login', strategy: 'email' },
                  },
                  {
                    type: 'form',
                    props: { id: 'oauth-form' },
                    action: {
                      type: 'auth',
                      method: 'login',
                      strategy: 'oauth',
                      provider: 'google',
                    },
                  },
                ],
              },
            ],
          },
          {
            // A social provider draws its button only with both of its credentials set
            env: {
              GOOGLE_CLIENT_ID: 'test-google-client-id',
              GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
            },
          }
        )

        // WHEN: the login page is rendered
        await page.goto('/login')

        // THEN (control): the email form paints a real submit button, so the
        // page rendered and the stylesheet is live.
        const submitButton = page.locator('#email-login-form button[type="submit"]')
        await expect(submitButton).toBeVisible()

        // THEN: the OAuth form holds exactly ONE interactive control. A button nested inside an
        // anchor is invalid HTML that browsers recover from inconsistently, leaving it to the
        // parser which of the two receives a click. A count of 1 forbids that shape.
        const oauthForm = page.locator('#oauth-form')
        await expect(oauthForm.locator('a, button')).toHaveCount(1)

        // THEN: and the survivor is the BUTTON, not the link. An OAuth sign-in ends in a
        // navigation, but a link is the wrong element: Better Auth starts a social sign-in at `POST
        // /sign-in/social` and answers it with JSON, so there is no URL an href can carry and no
        // no-JavaScript path to preserve. What the reader activates is an ACTION, and a button is
        // the element that says so.
        await expect(oauthForm.locator('a')).toHaveCount(0)
        await expect(oauthForm.getByRole('button', { name: /sign in with google/i })).toBeVisible()

        // THEN: the control is PAINTED. A control with no ground would read as plain text next to a
        // fully styled submit button; the submit button's own ground is the control proving the
        // stylesheet reached the page.
        const oauthBackground = await oauthForm
          .getByRole('button', { name: /sign in with google/i })
          .evaluate((el) => globalThis.getComputedStyle(el).backgroundColor)
        const submitBackground = await submitButton.evaluate(
          (el) => globalThis.getComputedStyle(el).backgroundColor
        )
        expect(submitBackground).not.toBe('rgba(0, 0, 0, 0)')
        expect(oauthBackground).not.toBe('rgba(0, 0, 0, 0)')
      }
    )

    // A social sign-in is an alternative to the form, not its primary action:
    // shadcn/ui's login-03 draws "Login with <provider>" as an OUTLINE button
    // the width of the card. The secondary recipe, a filled grey slab, would read as a second
    // primary.
    test(
      'APP-PAGES-AUTH-041: a social sign-in button is drawn with the outline button recipe, as shadcn login-03 draws Login with a provider, not the secondary one',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a sign-in page holding a Google sign-in, an outline button and
        // a secondary button drawn by the button component — the two recipes
        // the social button is compared against
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }, { type: 'oauth', providers: ['google'] }],
            },
            pages: [
              {
                name: 'login',
                path: '/login',
                meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
                components: [
                  {
                    type: 'form',
                    props: { id: 'oauth-form' },
                    action: {
                      type: 'auth',
                      method: 'login',
                      strategy: 'oauth',
                      provider: 'google',
                    },
                  },
                  {
                    type: 'button',
                    variant: 'outline',
                    label: 'Outline reference',
                    props: { id: 'outline-reference' },
                  },
                  {
                    type: 'button',
                    variant: 'secondary',
                    label: 'Secondary reference',
                    props: { id: 'secondary-reference' },
                  },
                ],
              },
            ],
          },
          {
            // A social provider draws its button only with both of its credentials set
            env: {
              GOOGLE_CLIENT_ID: 'test-google-client-id',
              GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
            },
          }
        )

        // WHEN: the sign-in page is rendered
        await page.goto('/login')
        const social = page.locator('#oauth-form [data-oauth-provider="google"]')
        await expect(social).toBeVisible()
        await expect(page.getByRole('button', { name: 'Outline reference' })).toBeVisible()

        const paint = (selector: string) =>
          page.locator(selector).evaluate((element) => {
            const style = getComputedStyle(element)
            return {
              background: style.backgroundColor,
              borderWidth: style.borderTopWidth,
              borderColor: style.borderTopColor,
              color: style.color,
            }
          })
        const outline = await paint('#outline-reference')
        const secondary = await paint('#secondary-reference')

        // THEN (control): the two recipes paint differently on this page, so
        // a match with one of them names the recipe the social button wears
        expect(outline).not.toEqual(secondary)

        // AND: the social button wears the outline recipe
        expect(await paint('#oauth-form [data-oauth-provider="google"]')).toEqual(outline)
      }
    )
  })

  // ============================================================================
  // Sub-story: Session-Aware Visibility (APP-PAGES-AUTH-014..018)
  // ============================================================================

  test.describe('Session-Aware Visibility', () => {
    test(
      'APP-PAGES-AUTH-014: visibility when authenticated shows component only to logged-in users',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a section visible only when authenticated
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
              components: [
                {
                  type: 'text',
                  content: 'Welcome to the site',
                  props: { id: 'public-content' },
                },
                {
                  type: 'text',
                  content: 'Your account details',
                  props: {
                    id: 'private-content',
                    visibility: { when: 'authenticated' },
                  },
                },
              ],
            },
          ],
        })

        // WHEN: an unauthenticated user visits the page
        await page.goto('/')

        // THEN: the public content should be visible but the private content should not
        await expect(page.locator('#public-content')).toBeVisible()
        await expect(page.locator('#private-content')).toBeHidden()
      }
    )

    test(
      'APP-PAGES-AUTH-015: visibility when unauthenticated shows component only to guests',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a section visible only when unauthenticated
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
              components: [
                {
                  type: 'text',
                  content: 'Sign up to get started!',
                  props: {
                    id: 'guest-banner',
                    visibility: { when: 'unauthenticated' },
                  },
                },
                {
                  type: 'text',
                  content: 'This is always visible',
                  props: { id: 'always-visible' },
                },
              ],
            },
          ],
        })

        // WHEN: an unauthenticated user visits the page
        await page.goto('/')

        // THEN: the guest banner should be visible
        await expect(page.locator('#guest-banner')).toBeVisible()
        await expect(page.locator('#always-visible')).toBeVisible()
      }
    )

    test(
      'APP-PAGES-AUTH-016: roles admin restricts visibility to admin role',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a section visible only to admin users
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
              components: [
                {
                  type: 'text',
                  content: 'Welcome everyone',
                  props: { id: 'public-section' },
                },
                {
                  type: 'text',
                  content: 'Admin controls',
                  props: {
                    id: 'admin-panel',
                    visibility: { roles: ['admin'] },
                  },
                },
              ],
            },
          ],
        })

        // WHEN: an unauthenticated user visits the page
        await page.goto('/')

        // THEN: the admin panel should not be visible
        await expect(page.locator('#public-section')).toBeVisible()
        await expect(page.locator('#admin-panel')).toBeHidden()
      }
    )

    test(
      'APP-PAGES-AUTH-017: multiple roles use OR logic for visibility',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a section visible to admin OR member roles
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
              components: [
                {
                  type: 'text',
                  content: 'Members and admins can see this',
                  props: {
                    id: 'members-area',
                    visibility: { roles: ['admin', 'member'] },
                  },
                },
                {
                  type: 'text',
                  content: 'Everyone can see this',
                  props: { id: 'public-area' },
                },
              ],
            },
          ],
        })

        // WHEN: an unauthenticated user visits the page
        await page.goto('/')

        // THEN: the members area should not be visible to unauthenticated users
        await expect(page.locator('#members-area')).toBeHidden()
        await expect(page.locator('#public-area')).toBeVisible()
      }
    )

    test(
      'APP-PAGES-AUTH-018: when and roles combine with AND logic',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a section requiring both authenticated AND admin role
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
              components: [
                {
                  type: 'text',
                  content: 'Admin dashboard content',
                  props: {
                    id: 'admin-dashboard',
                    visibility: { when: 'authenticated', roles: ['admin'] },
                  },
                },
                {
                  type: 'text',
                  content: 'Authenticated users only',
                  props: {
                    id: 'user-section',
                    visibility: { when: 'authenticated' },
                  },
                },
                {
                  type: 'text',
                  content: 'Public content',
                  props: { id: 'public-section' },
                },
              ],
            },
          ],
        })

        // WHEN: an unauthenticated user visits the page
        await page.goto('/')

        // THEN: only the public section should be visible
        // Both when AND roles must be satisfied (AND logic)
        await expect(page.locator('#admin-dashboard')).toBeHidden()
        await expect(page.locator('#user-section')).toBeHidden()
        await expect(page.locator('#public-section')).toBeVisible()
      }
    )
  })

  // ============================================================================
  // Sub-story: Gated Content Exclusion (APP-PAGES-AUTH-024..028)
  //
  // `visibility.when` / `visibility.roles` are access controls, so a reader
  // they exclude must not receive the gated text AT ALL. Every exclusion below
  // is asserted on the raw HTML the server answers with, never on a locator:
  // `toBeHidden()` is satisfied by a node carrying `display: none`.
  // ============================================================================

  test.describe('Gated Content Exclusion', () => {
    test(
      'APP-PAGES-AUTH-024: roles-gated content is left out of the page served to a member or a visitor',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, signOut }) => {
        // GIVEN: a staff intranet whose home page carries an admin-only block at
        // the top level and a second one nested inside a layout container
        await startServerWithSchema(INTRANET_APP)

        // WHEN: a signed-out visitor requests the page
        const visitorHtml = await readServedHtml(page, '/')

        // THEN: the public block is served and neither admin-only block is
        expect(visitorHtml).toContain(INTRANET_TEXT.canteen)
        expect(visitorHtml).not.toContain(INTRANET_TEXT.salaryReview)
        expect(visitorHtml).not.toContain(INTRANET_TEXT.boardMinutes)

        // WHEN: a signed-in member requests the same page
        await createAuthenticatedMember({
          email: 'lea.martin@northwind.example',
          password: 'MemberPass123!',
          name: 'Lea Martin',
        })
        const memberHtml = await readServedHtml(page, '/')

        // THEN: the member receives the public block and neither admin-only block
        expect(memberHtml).toContain(INTRANET_TEXT.canteen)
        expect(memberHtml).not.toContain(INTRANET_TEXT.salaryReview)
        expect(memberHtml).not.toContain(INTRANET_TEXT.boardMinutes)
        await signOut()
      }
    )

    test(
      'APP-PAGES-AUTH-025: roles-gated content is served to a reader holding the named role',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
        // GIVEN: the same staff intranet
        await startServerWithSchema(INTRANET_APP)

        // WHEN: an administrator requests the home page
        await createAuthenticatedAdmin({
          email: 'hr.admin@northwind.example',
          password: 'AdminPass123!',
          name: 'Hana Ruiz',
        })
        await page.goto('/')

        // THEN: both admin-only blocks are served and visible to them
        await expect(page.getByText(INTRANET_TEXT.salaryReview)).toBeVisible()
        await expect(page.getByText(INTRANET_TEXT.boardMinutes)).toBeVisible()
        expect(await readServedHtml(page, '/')).toContain(INTRANET_TEXT.salaryReview)
      }
    )

    test(
      'APP-PAGES-AUTH-026: when-gated content is left out of the page when the session state differs',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
        // GIVEN: an intranet with a signed-in-only block and a signed-out-only block
        await startServerWithSchema(INTRANET_APP)

        // WHEN: a signed-out visitor requests the page
        const visitorHtml = await readServedHtml(page, '/')

        // THEN: the visitor receives the sign-in hint and not the leave balance
        expect(visitorHtml).toContain(INTRANET_TEXT.signInHint)
        expect(visitorHtml).not.toContain(INTRANET_TEXT.leaveBalance)

        // WHEN: a signed-in member requests the page
        await createAuthenticatedMember({
          email: 'omar.diallo@northwind.example',
          password: 'MemberPass123!',
          name: 'Omar Diallo',
        })
        const memberHtml = await readServedHtml(page, '/')

        // THEN: the member receives the leave balance and not the sign-in hint
        expect(memberHtml).toContain(INTRANET_TEXT.leaveBalance)
        expect(memberHtml).not.toContain(INTRANET_TEXT.signInHint)
      }
    )

    test(
      'APP-PAGES-AUTH-027: a group reference in visibility roles admits every member of that group',
      { tag: ['@spec', '@domain:pages'] },
      async ({
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      }) => {
        // GIVEN: an intranet whose press-embargo block names the communications group
        await startServerWithSchema(INTRANET_APP)
        // The administrator is created first: the first account becomes the
        // organisation owner, and adding a team member is owner work.
        await createAuthenticatedAdmin({
          email: 'hr.admin@northwind.example',
          password: 'AdminPass123!',
          name: 'Hana Ruiz',
        })
        const { user: comms } = await createAuthenticatedMember({
          email: 'ines.moreau@northwind.example',
          password: 'MemberPass123!',
          name: 'Ines Moreau',
        })
        await createAuthenticatedMember({
          email: 'paul.weber@northwind.example',
          password: 'MemberPass123!',
          name: 'Paul Weber',
        })
        await signIn({ email: 'hr.admin@northwind.example', password: 'AdminPass123!' })
        await expectTeamMembershipGranted(page, 'communications', comms.id)

        // WHEN: a member of the communications group requests the page
        await signIn({ email: 'ines.moreau@northwind.example', password: 'MemberPass123!' })
        await page.goto('/')

        // THEN: the press-embargo block is served AND shown to them (a node
        // present but styled `display: none` must not pass this)
        await expect(page.getByText(INTRANET_TEXT.pressEmbargo)).toBeVisible()

        // WHEN: a member outside the group requests the same page
        await signIn({ email: 'paul.weber@northwind.example', password: 'MemberPass123!' })
        const outsiderHtml = await readServedHtml(page, '/')

        // THEN: the block is left out for them
        expect(outsiderHtml).not.toContain(INTRANET_TEXT.pressEmbargo)
      }
    )

    test(
      'APP-PAGES-AUTH-028: the app top role passes an admin-only visibility roles gate',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, createAuthenticatedEngineer }) => {
        // GIVEN: an intranet declaring `engineer` (level 90) as its highest role,
        // so the engine treats it as the unrestricted, administrator-equivalent role
        await startServerWithSchema(INTRANET_APP)

        // WHEN: a partner engineer requests the home page
        await createAuthenticatedEngineer({
          email: 'nora.lindqvist@northwind.example',
          password: 'EngineerPass123!',
          name: 'Nora Lindqvist',
        })
        await page.goto('/')

        // THEN: the admin-only blocks are shown to them, as `access: [admin]`
        // on a page already admits them (visible, not merely present)
        await expect(page.getByText(INTRANET_TEXT.salaryReview)).toBeVisible()
        await expect(page.getByText(INTRANET_TEXT.boardMinutes)).toBeVisible()
      }
    )

    test(
      'APP-PAGES-AUTH-035: a boolean visibility condition keeps a component for exactly the readers whose yes/no session field equals it',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, signUp, signOut }) => {
        // GIVEN: a security page with one block for readers who have two-step on,
        // one for readers who have not, and one compared with the string 'true'
        await startServerWithSchema(TWO_STEP_SECURITY_APP)

        // WHEN: Paul, who never turned two-step on, requests the page
        await signUp({
          email: 'paul.morel@marceau.example',
          password: 'Reliure-2026-Paul',
          name: 'Paul Morel',
        })
        const paulHtml = await readServedHtml(page, '/security')

        // THEN: he receives the "not protected" block and neither of the others
        expect(paulHtml).toContain(TWO_STEP_TEXT.unprotectedNote)
        expect(paulHtml).not.toContain(TWO_STEP_TEXT.protectedNote)
        expect(paulHtml).not.toContain(TWO_STEP_TEXT.stringTrue)
        await signOut()

        // WHEN: Inès turns two-step on and requests the same page
        await signUp({
          email: 'ines.garnier@marceau.example',
          password: 'Reliure-2026-Ines',
          name: 'Inès Garnier',
        })
        const enabled = await page.request.post('/api/auth/two-factor/enable', {
          data: { password: 'Reliure-2026-Ines' },
        })
        expect(enabled.status()).toBe(200)
        const { totpURI } = (await enabled.json()) as { totpURI: string }
        const secret = totpURI.match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
        const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
          data: { code: generateSync({ secret }) },
        })
        expect(verified.status()).toBe(200)
        const inesHtml = await readServedHtml(page, '/security')

        // THEN: she receives the "protected" block, not the other one, and the
        // block compared with the string 'true' is left out for her too
        expect(inesHtml).toContain(TWO_STEP_TEXT.protectedNote)
        expect(inesHtml).not.toContain(TWO_STEP_TEXT.unprotectedNote)
        expect(inesHtml).not.toContain(TWO_STEP_TEXT.stringTrue)
        await signOut()

        // WHEN: a signed-out visitor requests the page
        const visitorHtml = await readServedHtml(page, '/security')

        // THEN: no block gated on the field reaches someone who has no account
        expect(visitorHtml).toContain('Security')
        expect(visitorHtml).not.toContain(TWO_STEP_TEXT.protectedNote)
        expect(visitorHtml).not.toContain(TWO_STEP_TEXT.unprotectedNote)
      }
    )
  })

  // ============================================================================
  // Sub-story: Magic-Link Sign-In Form (APP-PAGES-AUTH-029..031)
  // ============================================================================

  test.describe('Magic-Link Sign-In Form', () => {
    test(
      'APP-PAGES-AUTH-029: a magic-link sign-in form asks for an email only and mails the sign-in link',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, mailpit }) => {
        // GIVEN: a client portal whose only strategy is the magic link
        await startServerWithSchema(MAGIC_LINK_PORTAL_APP)

        // WHEN: a client opens the sign-in page
        const html = await readServedHtml(page, '/sign-in')
        await page.goto('/sign-in')

        // THEN: the served form carries no password input, and once hydrated it
        // shows exactly one input, of type email
        expect(countPasswordInputs(html)).toBe(0)
        const inputs = page.locator('#magic-link-form input:not([type="hidden"])')
        await expect(inputs).toHaveCount(1)
        await expect(inputs.first()).toHaveAttribute('type', 'email')

        // WHEN: the client submits their email address
        const clientEmail = mailpit.email('camille.roux')
        await page.locator('#magic-link-form input[type="email"]').fill(clientEmail)
        await page.locator('#magic-link-form button[type="submit"]').click()

        // THEN: a sign-in link is mailed to that address
        const message = await mailpit.waitForEmail((e) => e.To[0]?.Address === clientEmail, {
          timeout: 30_000,
        })
        expect(message.HTML || message.Text).toContain('/api/auth/magic-link/verify')
      }
    )

    test(
      'APP-PAGES-AUTH-030: an email and password sign-in form keeps its email and password fields',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: the portal offering both strategies, with a password sign-in form
        await startServerWithSchema(DUAL_STRATEGY_PORTAL_APP)

        // WHEN: a client opens the sign-in page
        await page.goto('/sign-in')

        // THEN: the password form asks for an email and a password
        await expect(page.locator('#password-form input[type="email"]')).toHaveCount(1)
        await expect(page.locator('#password-form input[type="password"]')).toHaveCount(1)
      }
    )

    test(
      'APP-PAGES-AUTH-031: on an app offering both strategies each sign-in form follows the strategy it declares',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: one sign-in page carrying a magic-link form and a password form
        await startServerWithSchema(DUAL_STRATEGY_PORTAL_APP)

        // WHEN: a client opens the sign-in page
        const html = await readServedHtml(page, '/sign-in')
        await page.goto('/sign-in')

        // THEN: exactly one password input is served — the password form one
        expect(countPasswordInputs(html)).toBe(1)
        await expect(page.locator('#password-form input[type="password"]')).toHaveCount(1)

        // AND: the magic-link form asks for the email address alone
        await expect(page.locator('#magic-link-form input[type="password"]')).toHaveCount(0)
        await expect(page.locator('#magic-link-form input[type="email"]')).toHaveCount(1)
      }
    )
  })

  // ============================================================================
  // Sub-story: Password Reset (APP-PAGES-AUTH-019..021)
  // ============================================================================

  test.describe('Password Reset Flow', () => {
    test(
      'APP-PAGES-AUTH-019: method resetPassword renders password reset request form',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a page with a form action for password reset
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'forgot-password',
              path: '/forgot-password',
              meta: {
                lang: 'en-US',
                title: 'Forgot Password',
                description: 'Reset your password',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'reset-form' },
                  action: { type: 'auth', method: 'resetPassword', strategy: 'email' },
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the forgot password page
        await page.goto('/forgot-password')

        // THEN: the password reset form should be visible with an email input
        const form = page.locator('#reset-form')
        await expect(form).toBeVisible()
        await expect(form.locator('input[type="email"]')).toBeVisible()
        await expect(form.locator('button[type="submit"]')).toBeVisible()
        // Password field should NOT be visible on the request form
        await expect(form.locator('input[type="password"]')).toBeHidden()
      }
    )

    test(
      'APP-PAGES-AUTH-020: submitting the form sends a password reset email',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, signUp, executeQuery }) => {
        // GIVEN: a password reset request form and an existing user
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'forgot-password',
              path: '/forgot-password',
              meta: {
                lang: 'en-US',
                title: 'Forgot Password',
                description: 'Reset your password',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'reset-form' },
                  action: { type: 'auth', method: 'resetPassword', strategy: 'email' },
                },
              ],
            },
          ],
        })
        await signUp({
          email: 'user@example.com',
          password: 'existingPassword123',
          name: 'Existing User',
        })

        // WHEN: filling an email address and submitting the form
        await page.goto('/forgot-password')
        await page.locator('#reset-form input[type="email"]').fill('user@example.com')
        await page.locator('#reset-form button[type="submit"]').click()

        // THEN: a success message should be displayed confirming the email was sent
        // Wait specifically for the success text that appears only after form submission completes
        // (the button text "Send Reset Link" also matches "reset link", so we target the data-error div)
        await expect(page.locator('#reset-form [data-error]')).toContainText(/check your email/i, {
          timeout: 10_000,
        })

        // AND: a verification record should be created in the database
        // A reset row's identifier is stored hashed, so it cannot be told by a
        // `reset-password:` prefix: it is the row whose value is the person's id,
        // leaving out the two kinds kept as written (an invitation, whose value may
        // also be a bare id, and an account-deletion link)
        const result = await executeQuery(
          "SELECT * FROM auth.verification WHERE value = (SELECT id FROM auth.user WHERE email = $1) AND identifier NOT LIKE 'invitation:%' AND identifier NOT LIKE 'delete-account-%'",
          ['user@example.com']
        )
        expect(result.rows.length).toBeGreaterThanOrEqual(1)
      }
    )

    test(
      'APP-PAGES-AUTH-021: password reset validates token and allows setting new password',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: a password reset confirmation page with token-based form
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'reset-password',
              path: '/reset-password',
              meta: {
                lang: 'en-US',
                title: 'Reset Password',
                description: 'Set a new password',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'new-password-form' },
                  action: { type: 'auth', method: 'setNewPassword', strategy: 'email' },
                },
              ],
            },
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'login-form' },
                  action: { type: 'auth', method: 'login', strategy: 'email' },
                },
              ],
            },
          ],
        })

        // WHEN: navigating to the reset password page without a valid token
        await page.goto('/reset-password')

        // THEN: the form should show a new password input
        const form = page.locator('#new-password-form')
        await expect(form).toBeVisible()
        await expect(form.locator('input[type="password"]')).toBeVisible()

        // WHEN: submitting without a valid token
        await page.locator('#new-password-form input[type="password"]').fill('newSecurePass123')
        await page.locator('#new-password-form button[type="submit"]').click()

        // THEN: an error should be displayed about invalid or missing token
        await expect(page.locator('#new-password-form')).toContainText(
          /invalid|expired|token|error/i
        )
      }
    )

    // The way back in sits beside the password: shadcn/ui's login-03 draws
    // "Forgot your password?" at the end of the Password label row. The form
    // draws it itself — nothing to configure — when the app serves a page
    // holding a password-reset request form, and links it there.
    test(
      'APP-PAGES-AUTH-040: an email sign-in form on an app that serves a password-reset request page draws Forgot your password? at the end of its Password label row, and draws none where no such page is served',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema }) => {
        const signInPage = {
          name: 'sign-in',
          path: '/sign-in',
          meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the studio' },
          components: [
            {
              type: 'form' as const,
              props: { id: 'sign-in-form' },
              action: {
                type: 'auth' as const,
                method: 'login' as const,
                strategy: 'email' as const,
              },
            },
          ],
        }
        const forgotPage = {
          name: 'forgot',
          path: '/account/forgot',
          meta: { lang: 'en-US', title: 'Forgot password', description: 'Get a reset link' },
          components: [
            {
              type: 'form' as const,
              props: { id: 'reset-form' },
              action: {
                type: 'auth' as const,
                method: 'resetPassword' as const,
                strategy: 'email' as const,
              },
            },
          ],
        }

        // GIVEN: a photo studio's app serving a sign-in page and, at
        // /account/forgot, a password-reset request page
        await startServerWithSchema({
          name: 'studio-lumiere',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [signInPage, forgotPage],
        })

        // WHEN: a visitor opens the sign-in page
        await page.goto('/sign-in')
        const form = page.locator('#sign-in-form')
        const password = form.locator('input[type="password"]')
        await expect(password).toBeVisible()
        const label = form.locator('label').filter({ hasText: /^Password$/ })
        const link = form.getByRole('link', { name: 'Forgot your password?' })

        // THEN: the form draws one recovery link, to the page the app serves
        await expect(link).toHaveCount(1)
        await expect(link).toHaveAttribute('href', '/account/forgot')

        // AND: it shares the Password label's row — same parent, to the
        // label's right, on its line — above the input
        const sameRow = await label.evaluate(
          (node, other) => other !== null && node.parentElement === other.parentElement,
          await link.elementHandle()
        )
        expect(sameRow, 'the link is not in the Password label row').toBe(true)
        const labelBox = await label.boundingBox()
        const linkBox = await link.boundingBox()
        const inputBox = await password.boundingBox()
        expect(linkBox?.x ?? -Infinity).toBeGreaterThan(
          (labelBox?.x ?? Infinity) + (labelBox?.width ?? 0)
        )
        expect((linkBox?.y ?? Infinity) + (linkBox?.height ?? 0)).toBeLessThanOrEqual(
          inputBox?.y ?? -Infinity
        )

        // AND: it leads to the request form
        await link.click()
        await expect(page).toHaveURL(/\/account\/forgot$/)
        await expect(page.locator('#reset-form input[type="email"]')).toBeVisible()

        // WHEN: the same app serves no password-reset request page
        await startServerWithSchema({
          name: 'studio-lumiere',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [signInPage],
        })
        await page.goto('/sign-in')
        await expect(page.locator('#sign-in-form input[type="password"]')).toBeVisible()

        // THEN: the label row holds the label alone — no link to a page that
        // does not exist
        await expect(page.getByRole('link', { name: 'Forgot your password?' })).toHaveCount(0)
      }
    )
  })

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test exercising the full auth-components workflow end-to-end.
  // The source @spec tests require multiple server configurations (auth-on / auth-off / oauth) that
  // conflict, so it uses resetPublicSchema() between steps and signOut() before any unauth step so
  // a prior step's session never bleeds into the next one.
  // ============================================================================

  test(
    'APP-PAGES-AUTH-COMPONENTS-REGRESSION: user can complete full auth-components workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      signUp,
      signOut,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedEngineer,
      signIn,
      mailpit,
      request,
    }) => {
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ------------------------------------------------------------------
      // Sub-story: Login Form
      // ------------------------------------------------------------------

      await test.step('Setup: Start server with login + dashboard pages and auth enabled', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'login-form' },
                  action: {
                    type: 'auth',
                    method: 'login',
                    strategy: 'email',
                    onSuccess: { navigate: '/dashboard' },
                  },
                },
              ],
            },
            {
              name: 'dashboard',
              path: '/dashboard',
              access: 'authenticated',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Your dashboard' },
              components: [{ type: 'text', element: 'h1', content: 'Welcome to Dashboard' }],
            },
          ],
        })
      })

      await test.step('APP-PAGES-AUTH-001: Render login form with inputs', async () => {
        await page.goto('/login')
        const form = page.locator('#login-form')
        await expect(form).toBeVisible()
        await expect(form.locator('input[type="email"]')).toBeVisible()
        await expect(form.locator('input[type="password"]')).toBeVisible()
        await expect(form.locator('button[type="submit"]')).toBeVisible()
      })

      await test.step('APP-PAGES-AUTH-002: Validate email and password before submission', async () => {
        await page.goto('/login')
        await page.locator('#login-form button[type="submit"]').click()
        await expect(page.locator('#login-form')).toContainText(/required|invalid|email/i)
      })

      await test.step('APP-PAGES-AUTH-003: Display error for invalid credentials', async () => {
        await page.goto('/login')
        await page.locator('#login-form input[type="email"]').fill('wrong@example.com')
        await page.locator('#login-form input[type="password"]').fill('wrongpassword123')
        await page.locator('#login-form button[type="submit"]').click()
        await expect(page.locator('#login-form')).toContainText(/invalid|incorrect|failed/i)
      })

      await test.step('APP-PAGES-AUTH-004: Redirect to dashboard and create session in DB', async () => {
        await signUp({
          email: 'user@example.com',
          password: 'validpassword123',
          name: 'Test User',
        })
        await page.goto('/login')
        await page.locator('#login-form input[type="email"]').fill('user@example.com')
        await page.locator('#login-form input[type="password"]').fill('validpassword123')
        await page.locator('#login-form button[type="submit"]').click()
        await expect(page).toHaveURL(/\/dashboard/)
        await expect(page.locator('h1')).toContainText('Welcome to Dashboard')

        const result = await executeQuery(
          'SELECT * FROM auth.session WHERE "user_id" IN (SELECT id FROM auth."user" WHERE email = \'user@example.com\')'
        )
        expect(result.rows.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-PAGES-AUTH-005: Hide login form when auth not configured', async () => {
        // Sign out under the previous (auth-enabled) server so the browser
        // cookie is cleared before we restart with auth disabled.
        await signOut()
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'login-form' },
                  action: { type: 'auth', method: 'login', strategy: 'email' },
                },
              ],
            },
          ],
        })
        await page.goto('/login')
        await expect(page.locator('#login-form')).toBeHidden()
      })

      // ------------------------------------------------------------------
      // Sub-story: Signup Form
      // ------------------------------------------------------------------

      await test.step('Setup: Start server with signup + welcome pages and auth enabled', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'signup',
              path: '/signup',
              meta: { lang: 'en-US', title: 'Sign Up', description: 'Create a new account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'signup-form' },
                  action: {
                    type: 'auth',
                    method: 'signup',
                    strategy: 'email',
                    onSuccess: { navigate: '/welcome' },
                  },
                },
              ],
            },
            {
              name: 'welcome',
              path: '/welcome',
              access: 'authenticated',
              meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome to the app' },
              components: [{ type: 'text', element: 'h1', content: 'Welcome to the App' }],
            },
          ],
        })
      })

      await test.step('APP-PAGES-AUTH-006: Render signup form with inputs', async () => {
        await page.goto('/signup')
        const form = page.locator('#signup-form')
        await expect(form).toBeVisible()
        await expect(form.locator('input[type="email"]')).toBeVisible()
        await expect(form.locator('input[type="password"]')).toBeVisible()
        await expect(form.locator('button[type="submit"]')).toBeVisible()
      })

      await test.step('APP-PAGES-AUTH-007: Validate email and password before submission', async () => {
        await page.goto('/signup')
        await page.locator('#signup-form button[type="submit"]').click()
        await expect(page.locator('#signup-form')).toContainText(/required|invalid|email/i)
      })

      await test.step('APP-PAGES-AUTH-008: Successful signup redirects and persists user in DB', async () => {
        await page.goto('/signup')
        await page.locator('#signup-form input[type="email"]').fill('newuser@example.com')
        await page.locator('#signup-form input[type="password"]').fill('securePassword123')
        await page.locator('#signup-form button[type="submit"]').click()
        await expect(page).toHaveURL(/\/welcome/)
        await expect(page.locator('h1')).toContainText('Welcome to the App')

        const result = await executeQuery(
          'SELECT * FROM auth."user" WHERE email = \'newuser@example.com\''
        )
        expect(result.rows).toHaveLength(1)
      })

      await test.step('APP-PAGES-AUTH-009: Validate password requirements on signup', async () => {
        await page.goto('/signup')
        await page.locator('#signup-form input[type="email"]').fill('anotheruser@example.com')
        await page.locator('#signup-form input[type="password"]').fill('short')
        await page.locator('#signup-form button[type="submit"]').click()
        await expect(page.locator('#signup-form')).toContainText(
          /password|characters|length|short/i
        )
      })

      await test.step('APP-PAGES-AUTH-010: Hide signup form when auth not configured', async () => {
        // Sign out under the previous (auth-enabled) server so the browser
        // cookie is cleared before we restart with auth disabled.
        await signOut()
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              name: 'signup',
              path: '/signup',
              meta: { lang: 'en-US', title: 'Sign Up', description: 'Create a new account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'signup-form' },
                  action: { type: 'auth', method: 'signup', strategy: 'email' },
                },
              ],
            },
          ],
        })
        await page.goto('/signup')
        await expect(page.locator('#signup-form')).toBeHidden()
      })

      // ------------------------------------------------------------------
      // Sub-story: OAuth Social Login
      // ------------------------------------------------------------------

      await test.step('Setup: Start server with OAuth login configured for Google', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }, { type: 'oauth', providers: ['google'] }],
            },
            pages: [
              {
                name: 'login',
                path: '/login',
                meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
                components: [
                  {
                    type: 'form',
                    props: { id: 'login-form' },
                    action: {
                      type: 'auth',
                      method: 'login',
                      strategy: 'oauth',
                      provider: 'google',
                    },
                  },
                  {
                    type: 'form',
                    props: { id: 'oauth-form' },
                    action: {
                      type: 'auth',
                      method: 'login',
                      strategy: 'oauth',
                      provider: 'google',
                      onSuccess: { navigate: '/dashboard' },
                    },
                  },
                  // Control for APP-PAGES-AUTH-023: an email form whose submit IS
                  // a painted <button>, so the "no button in the OAuth form" and
                  // "the OAuth link has a ground" assertions are discriminating.
                  {
                    type: 'form',
                    props: { id: 'email-login-form' },
                    action: { type: 'auth', method: 'login', strategy: 'email' },
                  },
                ],
              },
              {
                name: 'dashboard',
                path: '/dashboard',
                access: 'authenticated',
                meta: { lang: 'en-US', title: 'Dashboard', description: 'Your dashboard' },
                components: [{ type: 'text', element: 'h2', content: 'Welcome Back' }],
              },
            ],
          },
          {
            env: {
              GOOGLE_CLIENT_ID: 'test-google-client-id',
              GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
            },
          }
        )
        // The provider is stubbed at the network boundary: the authorize URL is
        // a real accounts.google.com address, and no spec may depend on
        // outbound network.
        await page.route('https://accounts.google.com/**', (route) =>
          route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: '<html><body><h1>provider stub</h1></body></html>',
          })
        )
      })

      await test.step('APP-PAGES-AUTH-011: OAuth control starts social sign-in with a POST', async () => {
        const signInUrls: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/auth/sign-in/')) signInUrls.push(request.url())
        })
        await page.goto('/login')
        // Scoped to #login-form: this page renders TWO Google controls, so an
        // unscoped locator would be ambiguous under strict mode.
        const control = page.locator('#login-form [data-oauth-provider="google"]')
        await expect(control).toBeVisible()
        const socialSignIn = page.waitForRequest(
          (request) =>
            request.url().includes('/api/auth/sign-in/social') && request.method() === 'POST'
        )
        await control.click()
        const request = await socialSignIn
        expect(JSON.parse(request.postData() ?? '{}')).toMatchObject({ provider: 'google' })
        expect((await request.response())?.status()).toBe(200)
        // No GET is issued: no `/sign-in/:provider` route exists. The POST above is this absence's
        // positive control.
        expect(signInUrls.filter((url) => url.includes('/api/auth/sign-in/google'))).toEqual([])
        // AND the reader arrives at the provider. Asserted, not merely awaited:
        // starting the flow is only half of what the control promises, and the
        // POST resolving says nothing about the island having acted on the
        // authorize URL the response carried.
        //
        // It is also what keeps the NEXT step honest. Without it the redirect is
        // still in flight when this step returns, and it then lands on top of
        // the `/login` the following step has already navigated to.
        await expect(page).toHaveURL(/accounts\.google\.com/)
      })

      // The step TITLE must sit on the same line as `test.step(` —
      // `extractRegressionStepTitles` in scripts/progress/check-progress.ts matches per
      // LINE, so a title wrapped onto the next line is invisible to it and the
      // ID reports as uncovered.
      await test.step('APP-PAGES-AUTH-023: OAuth sign-in is one painted button', async () => {
        await page.goto('/login')
        const submitButton = page.locator('#email-login-form button[type="submit"]')
        await expect(submitButton).toBeVisible()
        const oauthForm = page.locator('#oauth-form')
        await expect(oauthForm.locator('a, button')).toHaveCount(1)
        await expect(oauthForm.locator('a')).toHaveCount(0)
        const oauthControl = oauthForm.getByRole('button', { name: /sign in with google/i })
        await expect(oauthControl).toBeVisible()
        const oauthBackground = await oauthControl.evaluate(
          (el) => globalThis.getComputedStyle(el).backgroundColor
        )
        const submitBackground = await submitButton.evaluate(
          (el) => globalThis.getComputedStyle(el).backgroundColor
        )
        expect(submitBackground).not.toBe('rgba(0, 0, 0, 0)')
        expect(oauthBackground).not.toBe('rgba(0, 0, 0, 0)')
      })

      await test.step('APP-PAGES-AUTH-041: the social sign-in wears the outline recipe, edged rather than edgeless', async () => {
        await page.goto('/login')
        const social = page.locator('#oauth-form [data-oauth-provider="google"]')
        await expect(social).toBeVisible()
        // The secondary recipe is edgeless (`border-transparent`); the outline
        // one draws its edge in the border colour.
        const edge = await social.evaluate((el) => globalThis.getComputedStyle(el).borderTopColor)
        expect(edge).not.toBe('rgba(0, 0, 0, 0)')
      })

      await test.step('APP-PAGES-AUTH-012: onSuccess navigate rides as the callbackURL', async () => {
        await page.goto('/login')
        // The destination is not carried by a `data-redirect` attribute.
        await expect(page.locator('#oauth-form')).toBeVisible()
        await expect(page.locator('#oauth-form')).not.toHaveAttribute('data-redirect', /.*/)
        const socialSignIn = page.waitForRequest(
          (request) =>
            request.url().includes('/api/auth/sign-in/social') && request.method() === 'POST'
        )
        await page.locator('#oauth-form [data-oauth-provider="google"]').click()
        const body = JSON.parse((await socialSignIn).postData() ?? '{}') as {
          readonly callbackURL?: string
        }
        expect(body.callbackURL).toBe('/dashboard')
        // Same settle as APP-PAGES-AUTH-011 above, for the same reason: the
        // step that follows reboots the server and navigates, and an OAuth
        // redirect still in flight would land on top of it.
        await expect(page).toHaveURL(/accounts\.google\.com/)
      })

      await test.step('APP-PAGES-AUTH-013: Hide OAuth form when provider not configured', async () => {
        await signOut()
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'oauth-form' },
                  action: {
                    type: 'auth',
                    method: 'login',
                    strategy: 'oauth',
                    provider: 'google',
                  },
                },
              ],
            },
          ],
        })
        await page.goto('/login')
        await expect(page.locator('#oauth-form')).toBeHidden()
      })

      // ------------------------------------------------------------------
      // Sub-story: Session-Aware Visibility
      // ------------------------------------------------------------------

      await test.step('Setup: Start server with all visibility configurations', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home page' },
              components: [
                {
                  type: 'text',
                  content: 'Welcome to the site',
                  props: { id: 'public-content' },
                },
                {
                  type: 'text',
                  content: 'Your account details',
                  props: {
                    id: 'private-content',
                    visibility: { when: 'authenticated' },
                  },
                },
                {
                  type: 'text',
                  content: 'Sign up to get started!',
                  props: {
                    id: 'guest-banner',
                    visibility: { when: 'unauthenticated' },
                  },
                },
                {
                  type: 'text',
                  content: 'This is always visible',
                  props: { id: 'always-visible' },
                },
                {
                  type: 'text',
                  content: 'Admin controls',
                  props: {
                    id: 'admin-panel',
                    visibility: { roles: ['admin'] },
                  },
                },
                {
                  type: 'text',
                  content: 'Members and admins can see this',
                  props: {
                    id: 'members-area',
                    visibility: { roles: ['admin', 'member'] },
                  },
                },
                {
                  type: 'text',
                  content: 'Admin dashboard content',
                  props: {
                    id: 'admin-dashboard',
                    visibility: { when: 'authenticated', roles: ['admin'] },
                  },
                },
                {
                  type: 'text',
                  content: 'Authenticated users only',
                  props: {
                    id: 'user-section',
                    visibility: { when: 'authenticated' },
                  },
                },
                {
                  type: 'text',
                  content: 'Public content',
                  props: { id: 'public-section' },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-AUTH-014: Hide authenticated-only content from guests', async () => {
        await page.goto('/')
        await expect(page.locator('#public-content')).toBeVisible()
        await expect(page.locator('#private-content')).toBeHidden()
      })

      await test.step('APP-PAGES-AUTH-015: Show unauthenticated-only content to guests', async () => {
        await expect(page.locator('#guest-banner')).toBeVisible()
        await expect(page.locator('#always-visible')).toBeVisible()
      })

      await test.step('APP-PAGES-AUTH-016: Hide admin-only content from guests', async () => {
        await expect(page.locator('#public-content')).toBeVisible()
        await expect(page.locator('#admin-panel')).toBeHidden()
      })

      await test.step('APP-PAGES-AUTH-017: Hide multi-role content from guests (OR logic)', async () => {
        await expect(page.locator('#members-area')).toBeHidden()
        await expect(page.locator('#public-section')).toBeVisible()
      })

      await test.step('APP-PAGES-AUTH-018: Hide content requiring both auth AND admin role', async () => {
        await expect(page.locator('#admin-dashboard')).toBeHidden()
        await expect(page.locator('#user-section')).toBeHidden()
        await expect(page.locator('#public-section')).toBeVisible()
      })

      // ------------------------------------------------------------------
      // Sub-story: Password Reset
      // ------------------------------------------------------------------

      await test.step('Setup: Start server with forgot-password + reset-password + login pages', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'forgot-password',
              path: '/forgot-password',
              meta: {
                lang: 'en-US',
                title: 'Forgot Password',
                description: 'Reset your password',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'reset-form' },
                  action: { type: 'auth', method: 'resetPassword', strategy: 'email' },
                },
              ],
            },
            {
              name: 'reset-password',
              path: '/reset-password',
              meta: {
                lang: 'en-US',
                title: 'Reset Password',
                description: 'Set a new password',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'new-password-form' },
                  action: { type: 'auth', method: 'setNewPassword', strategy: 'email' },
                },
              ],
            },
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
              components: [
                {
                  type: 'form',
                  props: { id: 'login-form' },
                  action: { type: 'auth', method: 'login', strategy: 'email' },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-AUTH-019: Render password reset request form', async () => {
        await page.goto('/forgot-password')
        const form = page.locator('#reset-form')
        await expect(form).toBeVisible()
        await expect(form.locator('input[type="email"]')).toBeVisible()
        await expect(form.locator('button[type="submit"]')).toBeVisible()
        await expect(form.locator('input[type="password"]')).toBeHidden()
      })

      await test.step('APP-PAGES-AUTH-020: Submit form sends reset email and creates verification record', async () => {
        await signUp({
          email: 'resetuser@example.com',
          password: 'existingPassword123',
          name: 'Reset User',
        })
        await signOut()
        await page.goto('/forgot-password')
        await page.locator('#reset-form input[type="email"]').fill('resetuser@example.com')
        await page.locator('#reset-form button[type="submit"]').click()
        await expect(page.locator('#reset-form [data-error]')).toContainText(/check your email/i, {
          timeout: 10_000,
        })

        // The reset row is found by its value (the person's id): its identifier is hashed
        const result = await executeQuery(
          "SELECT * FROM auth.verification WHERE value = (SELECT id FROM auth.user WHERE email = $1) AND identifier NOT LIKE 'invitation:%' AND identifier NOT LIKE 'delete-account-%'",
          ['resetuser@example.com']
        )
        expect(result.rows.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-PAGES-AUTH-021: Validate token and show new password form', async () => {
        await page.goto('/reset-password')
        const form = page.locator('#new-password-form')
        await expect(form).toBeVisible()
        await expect(form.locator('input[type="password"]')).toBeVisible()
        await page.locator('#new-password-form input[type="password"]').fill('newSecurePass123')
        await page.locator('#new-password-form button[type="submit"]').click()
        await expect(page.locator('#new-password-form')).toContainText(
          /invalid|expired|token|error/i
        )
      })

      await test.step('APP-PAGES-AUTH-040: the sign-in form draws Forgot your password? in its Password label row, to the reset request page', async () => {
        await page.goto('/login')
        const form = page.locator('#login-form')
        const label = form.locator('label').filter({ hasText: /^Password$/ })
        const link = form.getByRole('link', { name: 'Forgot your password?' })
        await expect(link).toHaveCount(1)
        await expect(link).toHaveAttribute('href', '/forgot-password')
        const sameRow = await label.evaluate(
          (node, other) => other !== null && node.parentElement === other.parentElement,
          await link.elementHandle()
        )
        expect(sameRow, 'the link is not in the Password label row').toBe(true)
        await link.click()
        await expect(page).toHaveURL(/\/forgot-password$/)
        await expect(page.locator('#reset-form input[type="email"]')).toBeVisible()
      })

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-AUTH-LOGOUT-FORM-REGRESSION: a logout form is a lone button that ends the session', async () => {
          await startServerWithSchema(
            {
              name: 'logout-form-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              pages: [
                {
                  name: 'login',
                  path: '/login',
                  meta: { lang: 'en-US', title: 'Login', description: 'Sign in' },
                  components: [
                    {
                      type: 'form',
                      props: { id: 'login-form' },
                      action: { type: 'auth', method: 'login', strategy: 'email' },
                    },
                  ],
                },
                {
                  name: 'account',
                  path: '/account',
                  access: { require: 'authenticated', redirectTo: '/login' },
                  meta: { lang: 'en-US', title: 'Account', description: 'Account' },
                  components: [
                    { type: 'text', element: 'h1', content: 'Account' },
                    {
                      type: 'form',
                      props: { id: 'sign-out-form' },
                      action: { type: 'auth', method: 'logout', submitLabel: 'Sign out' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-AUTH-032: a logout form renders only its button and signs the session out', async () => {
          await createAuthenticatedUser({
            email: 'rosalind.franklin@example.com',
            password: 'SecurePass123!',
            name: 'Rosalind Franklin',
          })
          await page.goto('/account')
          const signOutForm = page.locator('#sign-out-form')
          await expect(signOutForm.getByRole('button', { name: 'Sign out' })).toBeVisible()
          await expect(signOutForm.locator('input:not([type="hidden"])')).toHaveCount(0)
          await signOutForm.getByRole('button', { name: 'Sign out' }).click()
          await expect
            .poll(
              async () => {
                const res = await page.request.get('/api/auth/get-session')
                const text = (await res.text()).trim()
                return text === '' || text === 'null' || text === '{}'
              },
              { timeout: 10_000, message: 'the sign-out form left the session in place' }
            )
            .toBe(true)
          await page.goto('/account')
          await expect(page).toHaveURL(/\/login/)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-AUTH-LOGOUT-REGRESSION: logout button ends the session and gates protected pages', async () => {
          await startServerWithSchema(
            {
              name: 'logout-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              pages: [
                {
                  name: 'login',
                  path: '/login',
                  meta: { lang: 'en-US', title: 'Login', description: 'Sign in' },
                  components: [
                    {
                      type: 'form',
                      props: { id: 'login-form' },
                      action: { type: 'auth', method: 'login', strategy: 'email' },
                    },
                  ],
                },
                {
                  name: 'home',
                  path: '/home',
                  meta: { lang: 'en-US', title: 'Home', description: 'Home' },
                  components: [
                    {
                      type: 'button',
                      content: 'Log Out',
                      action: { type: 'auth', method: 'logout' },
                    },
                  ],
                },
                {
                  name: 'account',
                  path: '/account',
                  access: { require: 'authenticated', redirectTo: '/login' },
                  meta: { lang: 'en-US', title: 'Account', description: 'Account' },
                  components: [{ type: 'text', element: 'h1', content: 'Account' }],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-AUTH-022: action type auth method logout signs the session out', async () => {
          await createAuthenticatedUser({
            email: 'logout-regression@example.com',
            password: 'SecurePass123!',
            name: 'Logout Regression',
          })
          await page.goto('/account')
          await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible()

          await page.goto('/home')
          await page.getByRole('button', { name: 'Log Out' }).click()

          await expect
            .poll(
              async () => {
                const res = await page.request.get('/api/auth/get-session')
                const text = (await res.text()).trim()
                return text === '' || text === 'null' || text === '{}'
              },
              { timeout: 10_000, message: 'logout button was inert — session still present' }
            )
            .toBe(true)

          await page.goto('/account')
          await expect(page).toHaveURL(/\/login/)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-AUTH-VISIBILITY-REGRESSION: gated content reaches exactly the readers it names — Setup: boot the intranet with an admin, two members and an engineer', async () => {
          await startServerWithSchema(INTRANET_APP, { freshDatabase: true })
          await createAuthenticatedAdmin({
            email: 'hr.admin@northwind.example',
            password: 'AdminPass123!',
            name: 'Hana Ruiz',
          })
          const { user: comms } = await createAuthenticatedMember({
            email: 'ines.moreau@northwind.example',
            password: 'MemberPass123!',
            name: 'Ines Moreau',
          })
          await createAuthenticatedMember({
            email: 'paul.weber@northwind.example',
            password: 'MemberPass123!',
            name: 'Paul Weber',
          })
          await createAuthenticatedEngineer({
            email: 'nora.lindqvist@northwind.example',
            password: 'EngineerPass123!',
            name: 'Nora Lindqvist',
          })
          await signIn({ email: 'hr.admin@northwind.example', password: 'AdminPass123!' })
          await expectTeamMembershipGranted(page, 'communications', comms.id)
          await signOut()
        })

        await test.step('APP-PAGES-AUTH-024: admin-only blocks left out for visitor and member', async () => {
          const visitorHtml = await readServedHtml(page, '/')
          expect(visitorHtml).toContain(INTRANET_TEXT.canteen)
          expect(visitorHtml).not.toContain(INTRANET_TEXT.salaryReview)
          expect(visitorHtml).not.toContain(INTRANET_TEXT.boardMinutes)
          await signIn({ email: 'paul.weber@northwind.example', password: 'MemberPass123!' })
          const memberHtml = await readServedHtml(page, '/')
          expect(memberHtml).not.toContain(INTRANET_TEXT.salaryReview)
          expect(memberHtml).not.toContain(INTRANET_TEXT.boardMinutes)
        })

        await test.step('APP-PAGES-AUTH-025: admin-only blocks served to an administrator', async () => {
          await signIn({ email: 'hr.admin@northwind.example', password: 'AdminPass123!' })
          await page.goto('/')
          await expect(page.getByText(INTRANET_TEXT.salaryReview)).toBeVisible()
          await expect(page.getByText(INTRANET_TEXT.boardMinutes)).toBeVisible()
        })

        await test.step('APP-PAGES-AUTH-026: when-gated blocks follow the session state', async () => {
          await signOut()
          const visitorHtml = await readServedHtml(page, '/')
          expect(visitorHtml).toContain(INTRANET_TEXT.signInHint)
          expect(visitorHtml).not.toContain(INTRANET_TEXT.leaveBalance)
          await signIn({ email: 'paul.weber@northwind.example', password: 'MemberPass123!' })
          const memberHtml = await readServedHtml(page, '/')
          expect(memberHtml).toContain(INTRANET_TEXT.leaveBalance)
          expect(memberHtml).not.toContain(INTRANET_TEXT.signInHint)
        })

        await test.step('APP-PAGES-AUTH-027: a group reference admits members of the group', async () => {
          await signIn({ email: 'ines.moreau@northwind.example', password: 'MemberPass123!' })
          await page.goto('/')
          await expect(page.getByText(INTRANET_TEXT.pressEmbargo)).toBeVisible()
          await signIn({ email: 'paul.weber@northwind.example', password: 'MemberPass123!' })
          expect(await readServedHtml(page, '/')).not.toContain(INTRANET_TEXT.pressEmbargo)
        })

        await test.step('APP-PAGES-AUTH-028: the app top role passes an admin-only gate', async () => {
          await signIn({ email: 'nora.lindqvist@northwind.example', password: 'EngineerPass123!' })
          await page.goto('/')
          await expect(page.getByText(INTRANET_TEXT.salaryReview)).toBeVisible()
          await expect(page.getByText(INTRANET_TEXT.boardMinutes)).toBeVisible()
        })
      }

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-AUTH-MAGIC-LINK-REGRESSION: a reader signs in by magic link from a form without a password — APP-PAGES-AUTH-029: magic-link form asks for an email and mails the link', async () => {
          await startServerWithSchema(MAGIC_LINK_PORTAL_APP, { freshDatabase: true })
          expect(countPasswordInputs(await readServedHtml(page, '/sign-in'))).toBe(0)
          await page.goto('/sign-in')
          const inputs = page.locator('#magic-link-form input:not([type="hidden"])')
          await expect(inputs).toHaveCount(1)
          await expect(inputs.first()).toHaveAttribute('type', 'email')
          const clientEmail = mailpit.email('camille.roux')
          await page.locator('#magic-link-form input[type="email"]').fill(clientEmail)
          await page.locator('#magic-link-form button[type="submit"]').click()
          const message = await mailpit.waitForEmail((e) => e.To[0]?.Address === clientEmail, {
            timeout: 30_000,
          })
          expect(message.HTML || message.Text).toContain('/api/auth/magic-link/verify')
        })

        await test.step('APP-PAGES-AUTH-030: password form keeps email and password', async () => {
          await startServerWithSchema(DUAL_STRATEGY_PORTAL_APP)
          await page.goto('/sign-in')
          await expect(page.locator('#password-form input[type="email"]')).toHaveCount(1)
          await expect(page.locator('#password-form input[type="password"]')).toHaveCount(1)
        })

        await test.step('APP-PAGES-AUTH-031: each form follows its declared strategy', async () => {
          expect(countPasswordInputs(await readServedHtml(page, '/sign-in'))).toBe(1)
          await expect(page.locator('#magic-link-form input[type="password"]')).toHaveCount(0)
          await expect(page.locator('#magic-link-form input[type="email"]')).toHaveCount(1)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { password, submit } =
          await test.step('APP-PAGES-AUTH-COMPONENTS-REGRESSION-2: a sign-in submitted before its scripts run leaks no password and works once they run', async () => {
            await startServerWithSchema(SIGN_IN_WITH_DASHBOARD_APP, { freshDatabase: true })
            await signUp({
              email: 'user@example.com',
              password: 'validpassword123',
              name: 'Test User',
            })
            await page.context().clearCookies()
            const password = page.locator('#login-form input[type="password"]')
            const submit = page.locator('#login-form button[type="submit"]')

            return { password, submit }
          })

        await test.step('APP-PAGES-AUTH-033: before the scripts, no credential reaches an address; after them, the reader signs in', async () => {
          const leaked = requestsNaming(page, 'validpassword123')
          await page.route(PAGE_SCRIPT_PATTERN, (route) => route.abort())
          await page.goto('/login')
          await page.locator('#login-form input[type="email"]').fill('user@example.com')
          await password.fill('validpassword123')
          await pressAt(page, submit)
          await settleAfterSubmit(page)
          await password.press('Enter')
          await settleAfterSubmit(page)
          expect(new URL(page.url()).search).toBe('')
          expect(leaked()).toEqual([])
          await expect(submit).toBeDisabled()

          await page.unroute(PAGE_SCRIPT_PATTERN)
          await page.goto('/login')
          await page.locator('#login-form input[type="email"]').fill('user@example.com')
          await password.fill('validpassword123')
          await submit.click()
          await expect(page).toHaveURL(/\/dashboard/)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { control } =
          await test.step('APP-PAGES-AUTH-COMPONENTS-REGRESSION-3: a social sign-in pressed before its scripts run waits, and can be pressed once they run', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'oauth', providers: ['google'] }] },
                pages: [
                  {
                    name: 'login',
                    path: '/login',
                    meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
                    components: [
                      {
                        type: 'form',
                        props: { id: 'oauth-form' },
                        action: {
                          type: 'auth',
                          method: 'login',
                          strategy: 'oauth',
                          provider: 'google',
                        },
                      },
                    ],
                  },
                ],
              },
              {
                freshDatabase: true,
                env: {
                  GOOGLE_CLIENT_ID: 'test-google-client-id',
                  GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
                },
              }
            )
            const control = page.locator('#oauth-form [data-oauth-provider="google"]')

            return { control }
          })

        await test.step('APP-PAGES-AUTH-034: before the scripts the social sign-in is a waiting POST form; after them it can be pressed', async () => {
          await page.route(PAGE_SCRIPT_PATTERN, (route) => route.abort())
          await page.goto('/login')
          await pressAt(page, control)
          await settleAfterSubmit(page)
          expect(new URL(page.url()).search).toBe('')
          await expect(page.locator('#oauth-form')).toHaveAttribute('method', /^post$/i)
          await expect(control).toBeDisabled()

          await page.unroute(PAGE_SCRIPT_PATTERN)
          await page.goto('/login')
          await expect(control).toBeEnabled()
        })
      }

      {
        await test.step('APP-PAGES-AUTH-COMPONENTS-REGRESSION-4: a security card shows each reader the half that matches her two-step state', async () => {
          await startServerWithSchema(TWO_STEP_SECURITY_APP, { freshDatabase: true })
        })

        await test.step('APP-PAGES-AUTH-035: a boolean condition keeps a block for exactly the readers whose two-step state matches', async () => {
          await signUp({
            email: 'paul.morel@marceau.example',
            password: 'Reliure-2026-Paul',
            name: 'Paul Morel',
          })
          const paulHtml = await readServedHtml(page, '/security')
          expect(paulHtml).toContain(TWO_STEP_TEXT.unprotectedNote)
          expect(paulHtml).not.toContain(TWO_STEP_TEXT.protectedNote)
          expect(paulHtml).not.toContain(TWO_STEP_TEXT.stringTrue)
          await signOut()

          await signUp({
            email: 'ines.garnier@marceau.example',
            password: 'Reliure-2026-Ines',
            name: 'Inès Garnier',
          })
          const enabled = await page.request.post('/api/auth/two-factor/enable', {
            data: { password: 'Reliure-2026-Ines' },
          })
          expect(enabled.status()).toBe(200)
          const { totpURI } = (await enabled.json()) as { totpURI: string }
          const secret = totpURI.match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
          const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
            data: { code: generateSync({ secret }) },
          })
          expect(verified.status()).toBe(200)
          const inesHtml = await readServedHtml(page, '/security')
          expect(inesHtml).toContain(TWO_STEP_TEXT.protectedNote)
          expect(inesHtml).not.toContain(TWO_STEP_TEXT.unprotectedNote)
          expect(inesHtml).not.toContain(TWO_STEP_TEXT.stringTrue)
          await signOut()

          const visitorHtml = await readServedHtml(page, '/security')
          expect(visitorHtml).not.toContain(TWO_STEP_TEXT.protectedNote)
          expect(visitorHtml).not.toContain(TWO_STEP_TEXT.unprotectedNote)
        })
      }

      {
        // The error summary of the sign-in form
        await test.step('APP-PAGES-AUTH-ERROR-SUMMARY-REGRESSION: boot its app', async () => {
          await startServerWithSchema(signInPage, { freshDatabase: true })
        })

        await test.step('APP-PAGES-AUTH-036: no alert region at rest, served or mounted', async () => {
          const html = await (await request.get('/sign-in')).text()
          const form = /<form[^>]*id="sign-in-form"[\s\S]*?<\/form>/.exec(html)?.[0] ?? ''
          expect(form).not.toMatch(/role="alert"/)
          await page.goto('/sign-in')
          await expect(page.locator('#sign-in-form button[type="submit"]')).toBeEnabled()
          await expect(page.locator('#sign-in-form [role="alert"]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-AUTH-037: a refused submit inserts one summary, and a second keeps one', async () => {
          const alerts = page.locator('#sign-in-form [role="alert"]')
          await page.locator('#sign-in-form button[type="submit"]').click()
          await expect(alerts).toHaveCount(1)
          await expect(alerts.locator('li')).toHaveCount(2)
          await page
            .locator('#sign-in-form input[type="email"]')
            .fill('maya.okafor@harbour.example')
          await page.locator('#sign-in-form button[type="submit"]').click()
          await expect(alerts).toHaveCount(1)
          await expect(alerts.locator('li')).toHaveCount(1)
        })
      }

      {
        // ── Story: a new password states its rule before the reader fails it ──
        await test.step('APP-PAGES-AUTH-038: a sign-up password states the configured minimum; the sign-in one states none', async () => {
          await startServerWithSchema(passwordRuleSignUpApp, { freshDatabase: true })
          await expectSignUpRuleAndNoneOnSignIn(page)
        })

        await test.step('APP-PAGES-AUTH-039: a set-new-password form on a French page states the rule in French', async () => {
          await startServerWithSchema(passwordRuleFrenchResetApp, { freshDatabase: true })
          await expectFrenchResetRule(page)
        })
      }
    }
  )

  // A button with `action: { type: 'auth', method: 'logout' }`: clicking it signs the session out
  // (Better Auth sign-out) and, when the button's auth action declares a redirect (via
  // `onSuccess.navigate`), navigates there afterward.

  test(
    'APP-PAGES-AUTH-022: action type auth method logout signs the session out',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an authenticated user on a page with a logout button, plus a
      // protected page that redirects guests to /login.
      await startServerWithSchema({
        name: 'logout-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Sign in' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: { type: 'auth', method: 'login', strategy: 'email' },
              },
            ],
          },
          {
            name: 'home',
            path: '/home',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [
              {
                type: 'button',
                content: 'Log Out',
                action: { type: 'auth', method: 'logout' },
              },
            ],
          },
          {
            name: 'account',
            path: '/account',
            access: { require: 'authenticated', redirectTo: '/login' },
            meta: { lang: 'en-US', title: 'Account', description: 'Account' },
            components: [{ type: 'text', element: 'h1', content: 'Account' }],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'logout-user@example.com',
        password: 'SecurePass123!',
        name: 'Logout User',
      })

      // Sanity: the session is live — the protected page renders its content.
      await page.goto('/account')
      await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible()

      // WHEN: the user clicks the logout button
      await page.goto('/home')
      await page.getByRole('button', { name: 'Log Out' }).click()

      // THEN: the session is gone — the auth session endpoint no longer returns
      // a session, and the protected page now redirects to /login.
      await expect
        .poll(
          async () => {
            const res = await page.request.get('/api/auth/get-session')
            const text = (await res.text()).trim()
            return text === '' || text === 'null' || text === '{}'
          },
          { timeout: 10_000, message: 'logout button was inert — session still present' }
        )
        .toBe(true)

      await page.goto('/account')
      await expect(page).toHaveURL(/\/login/)
    }
  )

  test(
    'APP-PAGES-AUTH-032: a form whose auth action is logout renders only its button, and submitting it signs the session out',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a header-style sign-out control declared as a form whose auth
      // action is logout, plus a protected page that sends guests to /login
      await startServerWithSchema({
        name: 'logout-form-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Sign in' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: { type: 'auth', method: 'login', strategy: 'email' },
              },
            ],
          },
          {
            name: 'account',
            path: '/account',
            access: { require: 'authenticated', redirectTo: '/login' },
            meta: { lang: 'en-US', title: 'Account', description: 'Account' },
            components: [
              { type: 'text', element: 'h1', content: 'Account' },
              {
                type: 'form',
                props: { id: 'sign-out-form' },
                action: { type: 'auth', method: 'logout', submitLabel: 'Sign out' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'rosalind.franklin@example.com',
        password: 'SecurePass123!',
        name: 'Rosalind Franklin',
      })

      // WHEN: the signed-in reader opens her account page
      await page.goto('/account')
      await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible()
      const signOutForm = page.locator('#sign-out-form')

      // THEN: the sign-out form offers its button and nothing else — no email
      // or password inputs to fill
      await expect(signOutForm.getByRole('button', { name: 'Sign out' })).toBeVisible()
      await expect(signOutForm.locator('input:not([type="hidden"])')).toHaveCount(0)
      await expect(page.getByLabel(/email/i)).toHaveCount(0)
      await expect(page.getByLabel(/password/i)).toHaveCount(0)

      // WHEN: she presses Sign out
      await signOutForm.getByRole('button', { name: 'Sign out' }).click()

      // THEN: her session is gone, and the protected page sends her to /login
      await expect
        .poll(
          async () => {
            const res = await page.request.get('/api/auth/get-session')
            const text = (await res.text()).trim()
            return text === '' || text === 'null' || text === '{}'
          },
          { timeout: 10_000, message: 'the sign-out form left the session in place' }
        )
        .toBe(true)
      await page.goto('/account')
      await expect(page).toHaveURL(/\/login/)
    }
  )
})

test.describe('US-PAGES-AUTH-COMPONENTS: the error summary exists only while there are errors', () => {
  test(
    'APP-PAGES-AUTH-036: a sign-in form at rest carries no alert region and no error summary sentence, in the server markup or once mounted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a crew rota sign-in page
      await startServerWithSchema(signInPage)

      // WHEN: the page is served
      const html = await (await request.get('/sign-in')).text()
      const form = /<form[^>]*id="sign-in-form"[\s\S]*?<\/form>/.exec(html)?.[0] ?? ''
      expect(form, 'the sign-in form is in the served page').not.toBe('')

      // THEN: the form markup holds no alert region and no summary sentence
      expect(form).not.toMatch(/role="alert"/)
      expect(form).not.toContain(SUMMARY_SENTENCE)

      // WHEN: a reader opens it in a browser and the form mounts
      await page.goto('/sign-in')
      await page.locator('#sign-in-form input[type="email"]').fill('maya.okafor@harbour.example')
      await expect(page.locator('#sign-in-form button[type="submit"]')).toBeEnabled()

      // THEN: still no alert region, hidden or not
      await expect(page.locator('#sign-in-form [role="alert"]')).toHaveCount(0)
      await expect(page.locator('#sign-in-form')).not.toContainText(SUMMARY_SENTENCE)
    }
  )

  test(
    'APP-PAGES-AUTH-037: a refused sign-in inserts exactly one error summary listing each invalid field, and a second refusal still leaves exactly one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the crew rota sign-in page, with no alert region at rest
      await startServerWithSchema(signInPage)
      await page.goto('/sign-in')
      const alerts = page.locator('#sign-in-form [role="alert"]')
      await expect(alerts).toHaveCount(0)

      // WHEN: a reader submits the form empty
      await page.locator('#sign-in-form button[type="submit"]').click()

      // THEN: one alert appears: the summary sentence and one entry per invalid field
      await expect(alerts).toHaveCount(1)
      const summary = page.getByRole('alert').filter({ hasText: SUMMARY_SENTENCE })
      await expect(summary).toBeVisible()
      await expect(summary.locator('li')).toHaveCount(2)

      // WHEN: they fill the email only and submit again
      await page.locator('#sign-in-form input[type="email"]').fill('maya.okafor@harbour.example')
      await page.locator('#sign-in-form button[type="submit"]').click()

      // THEN: still one alert, now listing the one field left invalid
      await expect(alerts).toHaveCount(1)
      await expect(summary.locator('li')).toHaveCount(1)
    }
  )
})

// ── The password rule under a new password (APP-PAGES-AUTH-038, -039) ──────
//
// Every password field that SETS a password — the browser's `new-password`: sign-up, a new password
// from a reset link, an accepted invitation — states the app's rule as its description, composed by
// the server in the page language from the configured `minPasswordLength`. The sign-in field states
// none.

/** An app whose minimum is 12, with a sign-up page and a sign-in page. */
const passwordRuleSignUpApp = {
  name: 'password-rule-signup-app',
  auth: { strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }] },
  pages: [
    {
      name: 'join',
      path: '/join',
      meta: { lang: 'en-GB', title: 'Join the studio', description: 'Create your account' },
      components: [
        {
          type: 'form',
          props: { id: 'join-form' },
          action: { type: 'auth', method: 'signup', strategy: 'email' },
        },
      ],
    },
    {
      name: 'sign-in',
      path: '/sign-in',
      meta: { lang: 'en-GB', title: 'Sign in', description: 'Sign in to the studio' },
      components: [
        {
          type: 'form',
          props: { id: 'studio-sign-in' },
          action: { type: 'auth', method: 'login', strategy: 'email' },
        },
      ],
    },
  ],
} as const

/** A French app on the default minimum, with a set-new-password page. */
const passwordRuleFrenchResetApp = {
  name: 'password-rule-french-reset-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
  },
  pages: [
    {
      name: 'nouveau-mot-de-passe',
      path: '/nouveau-mot-de-passe',
      meta: {
        lang: 'fr-FR',
        title: 'Nouveau mot de passe',
        description: 'Choisissez un nouveau mot de passe',
      },
      components: [
        {
          type: 'form',
          props: { id: 'new-password-form' },
          action: { type: 'auth', method: 'setNewPassword', strategy: 'email' },
        },
      ],
    },
  ],
} as const

/** -038: the sign-up password states 12; the sign-in password states nothing. */
async function expectSignUpRuleAndNoneOnSignIn(page: Page): Promise<void> {
  await page.goto('/join')
  const password = page.locator('#join-form input[type="password"]')
  await expect(password).toBeVisible()
  // THEN: the rule is the field's own description, with the configured number
  await expect(password).toHaveAccessibleDescription('At least 12 characters')
  // AND: it is in the page the server sent, not computed in the browser
  const served = await (await page.request.get('/join')).text()
  expect(served).toContain('At least 12 characters')

  // CONTROL: the sign-in password asks for one the reader has — no rule
  await page.goto('/sign-in')
  const signInPassword = page.locator('#studio-sign-in input[type="password"]')
  await expect(signInPassword).toBeVisible()
  await expect(signInPassword).toHaveAccessibleDescription('')
  expect(await (await page.request.get('/sign-in')).text()).not.toContain('At least')
}

/** -039: the new password on a French page states the default minimum in French. */
async function expectFrenchResetRule(page: Page): Promise<void> {
  await page.goto('/nouveau-mot-de-passe')
  const password = page.locator('#new-password-form input[type="password"]')
  await expect(password).toBeVisible()
  await expect(password).toHaveAccessibleDescription('Au moins 8 caractères')
}

test.describe('US-PAGES-AUTH-COMPONENTS: the password rule under a new password', () => {
  test(
    'APP-PAGES-AUTH-038: a sign-up password field states the configured minimum as its description, in the served page, and the sign-in password field states none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose minimum password length is 12
      await startServerWithSchema(passwordRuleSignUpApp)

      // WHEN: a visitor opens the sign-up page, then the sign-in page
      // THEN: the sign-up password reads "At least 12 characters"; sign-in none
      await expectSignUpRuleAndNoneOnSignIn(page)
    }
  )

  test(
    'APP-PAGES-AUTH-039: a set-new-password form on a French page states the default rule in French',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a French app on the default minimum of 8
      await startServerWithSchema(passwordRuleFrenchResetApp)

      // WHEN: a reader opens the page a reset link leads to
      // THEN: the new password reads « Au moins 8 caractères »
      await expectFrenchResetRule(page)
    }
  )
})
