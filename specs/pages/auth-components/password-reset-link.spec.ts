/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the password reset link a page form sends
 *
 * Source: docs/user-stories/as-developer/pages/auth-components/password-reset-link.md
 * User Story: US-PAGES-AUTH-COMPONENTS-PASSWORD-RESET-LINK
 *
 * A page form with `method: resetPassword` asks for the reset email. The
 * link in that email must open the app's own page holding the
 * `setNewPassword` form, never the operator console's reset page under
 * `/_admin`. The console's own recovery flow keeps its page
 * (ADMIN-DASHBOARD-PASSWORD-RESET-005).
 *
 * A sub-story of US-PAGES-AUTH-COMPONENTS, which holds 50 criteria.
 */

const CLIENT_PASSWORD = 'Atelier-Lyon-2026'
const NEW_PASSWORD = 'Atelier-Nantes-2027'

/** The Atelier client portal: sign-in, forgotten password and, optionally, the page choosing a new one. */
const clientPortal = (newPasswordPage: { readonly path: string } | undefined) =>
  ({
    name: 'atelier-client-portal',
    auth: { strategies: [{ type: 'emailAndPassword' }], loginPage: '/sign-in' },
    pages: [
      {
        name: 'sign-in',
        path: '/sign-in',
        meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to your projects' },
        components: [
          {
            type: 'form',
            props: { id: 'login-form' },
            action: { type: 'auth', method: 'login', strategy: 'email' },
          },
        ],
      },
      {
        name: 'forgot-password',
        path: '/forgot-password',
        meta: { lang: 'en-US', title: 'Forgot password', description: 'Get a reset link' },
        components: [
          {
            type: 'form',
            props: { id: 'reset-form' },
            action: { type: 'auth', method: 'resetPassword', strategy: 'email' },
          },
        ],
      },
      ...(newPasswordPage === undefined
        ? []
        : [
            {
              name: 'choose-password',
              path: newPasswordPage.path,
              meta: {
                lang: 'en-US',
                title: 'Choose a new password',
                description: 'Set the password you will sign in with',
              },
              components: [
                {
                  type: 'form' as const,
                  props: { id: 'new-password-form' },
                  action: {
                    type: 'auth' as const,
                    method: 'setNewPassword' as const,
                    strategy: 'email' as const,
                  },
                },
              ],
            },
          ]),
    ],
  }) as const

const isResetRequest = (request: Request): boolean =>
  request.method() === 'POST' && request.url().endsWith('/api/auth/request-password-reset')

/** Submit the forgotten-password form for `email`; returns the `redirectTo` the form sent. */
async function requestResetFromPage(page: Page, email: string): Promise<unknown> {
  await page.goto('/forgot-password')
  await page.locator('#reset-form input[type="email"]').fill(email)
  const [request] = await Promise.all([
    page.waitForRequest(isResetRequest),
    page.locator('#reset-form button[type="submit"]').click(),
  ])
  await expect(page.locator('#reset-form [data-error]')).toContainText(/check your email/i)
  return (request.postDataJSON() as { readonly redirectTo?: unknown }).redirectTo
}

/** The reset link of the latest reset email sent to `email`, as a path on this server. */
async function resetLinkSentTo(mailpit: MailpitHelper, email: string): Promise<string> {
  const message = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === email && /password|reset/i.test(e.Subject)
  )
  const href = /href="([^"]*\/api\/auth\/reset-password\/[^"]*)"/.exec(message.HTML)?.[1]
  expect(href, 'the reset email carries a reset link').toBeDefined()
  // The link's path and query only: the address the server writes into the
  // email names the host it was started on, which a test server binds at random.
  const link = new URL((href ?? '').replaceAll('&amp;', '&'))
  return `${link.pathname}${link.search}`
}

/**
 * Follow a reset link the way the reader's browser does and return where it
 * lands, as a path on this server. The redirect is read by hand: the address
 * it names carries the host the server was configured with, which a test
 * server does not answer on.
 */
async function openResetLink(page: Page, link: string): Promise<URL> {
  const response = await page.request.get(link, { maxRedirects: 0 })
  expect(response.status(), 'the reset link redirects to the page choosing the password').toBe(302)
  const target = new URL(response.headers()['location'] ?? '', 'http://reset.invalid')
  await page.goto(`${target.pathname}${target.search}`)
  return new URL(page.url())
}

test.describe('US-PAGES-AUTH-COMPONENTS-PASSWORD-RESET-LINK: Password reset link', () => {
  test(
    'APP-PAGES-AUTH-042: the reset link a page form sends opens the page holding the setNewPassword form, with its token',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: a client portal whose new-password form sits at
      // /account/choose-password, and a client who forgot her password
      await startServerWithSchema(clientPortal({ path: '/account/choose-password' }))
      const email = mailpit.email('camille.roux')
      await signUp({ email, password: CLIENT_PASSWORD, name: 'Camille Roux' })

      // WHEN: she asks for a reset link from the portal's own form
      const redirectTo = await requestResetFromPage(page, email)

      // THEN: the form asks for the link to land on the portal's page
      expect(redirectTo).toBe('/account/choose-password')

      // AND: the emailed link opens that page carrying the token
      const landed = await openResetLink(page, await resetLinkSentTo(mailpit, email))
      expect(landed.pathname).toBe('/account/choose-password')
      expect(landed.searchParams.get('token')).toBeTruthy()
      await expect(page.locator('#new-password-form input[type="password"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-AUTH-043: on an app with no setNewPassword page the reset link a page form sends lands on /reset-password/new, never the console page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, mailpit }) => {
      // GIVEN: a client portal declaring a forgotten-password form but no
      // page holding a setNewPassword form
      await startServerWithSchema(clientPortal(undefined))
      const email = mailpit.email('camille.roux')
      await signUp({ email, password: CLIENT_PASSWORD, name: 'Camille Roux' })

      // WHEN: a client asks for a reset link from the portal's form
      const redirectTo = await requestResetFromPage(page, email)

      // THEN: the form falls back to the one documented address
      expect(redirectTo).toBe('/reset-password/new')

      // AND: the emailed link points there, not under /_admin
      const link = decodeURIComponent(await resetLinkSentTo(mailpit, email))
      expect(link).toContain('callbackURL=/reset-password/new')
      expect(link).not.toContain('/_admin')
    }
  )

  test(
    'APP-PAGES-AUTH-044: a new password set on the page the reset link opens signs in, and the old one is refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn, mailpit }) => {
      // GIVEN: the client portal and a client holding a reset link
      await startServerWithSchema(clientPortal({ path: '/account/choose-password' }))
      const email = mailpit.email('camille.roux')
      await signUp({ email, password: CLIENT_PASSWORD, name: 'Camille Roux' })
      await requestResetFromPage(page, email)
      const landed = await openResetLink(page, await resetLinkSentTo(mailpit, email))
      expect(landed.pathname).toBe('/account/choose-password')

      // WHEN: she chooses a new password on the page the link opened
      await page.locator('#new-password-form input[type="password"]').fill(NEW_PASSWORD)
      const [reset] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            response.url().endsWith('/api/auth/reset-password')
        ),
        page.locator('#new-password-form button[type="submit"]').click(),
      ])

      // THEN: the password is changed
      expect(reset.status()).toBe(200)

      // AND: the old password is refused and the new one signs in
      await expect(signIn({ email, password: CLIENT_PASSWORD })).rejects.toThrow(/401|403|400/)
      await signIn({ email, password: NEW_PASSWORD })
    }
  )

  test(
    'APP-PAGES-AUTH-048: once a new password is set, the form gives way to a status message saying so, with a link to the sign-in page, the focus moved to it, in the page language and at 320 pixels wide',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn, mailpit }) => {
      // GIVEN: the client portal, whose new-password form declares no onSuccess, and a client holding a reset link
      await startServerWithSchema(clientPortal({ path: '/account/choose-password' }))
      const email = mailpit.email('camille.roux')
      await signUp({ email, password: CLIENT_PASSWORD, name: 'Camille Roux' })
      await requestResetFromPage(page, email)
      await page.setViewportSize({ width: 320, height: 640 })
      await openResetLink(page, await resetLinkSentTo(mailpit, email))

      // WHEN: she chooses a new password
      await page.locator('#new-password-form input[type="password"]').fill(NEW_PASSWORD)
      await page.locator('#new-password-form button[type="submit"]').click()

      // THEN: a status message says the password is set, and the focus is on it
      const done = page.getByRole('status').filter({ hasText: 'Your password is set.' })
      await expect(done).toHaveText(/^Your password is set\. Use it to sign in\./)
      await expect(done).toBeFocused()

      // AND: it offers the next step, the app's sign-in page
      await expect(done.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute(
        'href',
        '/sign-in'
      )

      // AND: the spent form is gone, so nothing invites her to send it again
      await expect(page.locator('#new-password-form input[type="password"]')).toHaveCount(0)

      // AND: the message fits the narrow screen, with no sideways scroll
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        320
      )

      // AND: the password she chose is the one that signs in
      await signIn({ email, password: NEW_PASSWORD })

      // GIVEN: the same portal written in French, and a client holding a reset link
      const english = clientPortal({ path: '/account/choose-password' })
      await startServerWithSchema(
        {
          ...english,
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          },
          pages: english.pages.map((entry) => ({
            ...entry,
            meta: { ...entry.meta, lang: 'fr-FR' },
          })),
        },
        { freshDatabase: true }
      )
      await page.context().clearCookies()
      const french = mailpit.email('lea.dubreuil')
      await signUp({ email: french, password: CLIENT_PASSWORD, name: 'Léa Dubreuil' })
      const asked = await page.request.post('/api/auth/request-password-reset', {
        data: { email: french, redirectTo: '/account/choose-password' },
      })
      expect(asked.status()).toBe(200)
      const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === french)
      const href = /href="([^"]*\/api\/auth\/reset-password\/[^"]*)"/.exec(mail.HTML)?.[1] ?? ''
      const link = new URL(href.replaceAll('&amp;', '&'))
      await openResetLink(page, `${link.pathname}${link.search}`)

      // WHEN: she chooses a new password
      await page.locator('#new-password-form input[type="password"]').fill(NEW_PASSWORD)
      await page.locator('#new-password-form button[type="submit"]').click()

      // THEN: the message and its link are in French, addressing her as « vous »
      const fait = page
        .getByRole('status')
        .filter({ hasText: 'Votre mot de passe est enregistré.' })
      await expect(fait).toHaveText(
        /^Votre mot de passe est enregistré\. Utilisez-le pour vous connecter\./
      )
      await expect(fait).toBeFocused()
      await expect(fait.getByRole('link', { name: 'Se connecter', exact: true })).toHaveAttribute(
        'href',
        '/sign-in'
      )
    }
  )

  // The file's one regression.
  test(
    'APP-PAGES-AUTH-RESET-LINK-REGRESSION: a client resets her password from the portal and lands on the portal, not the console',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn, mailpit }) => {
      const email = mailpit.email('camille.roux')

      await test.step('APP-PAGES-AUTH-042: the reset link opens the page holding the setNewPassword form', async () => {
        await startServerWithSchema(clientPortal({ path: '/account/choose-password' }))
        await signUp({ email, password: CLIENT_PASSWORD, name: 'Camille Roux' })
        expect(await requestResetFromPage(page, email)).toBe('/account/choose-password')
        const landed = await openResetLink(page, await resetLinkSentTo(mailpit, email))
        expect(landed.pathname).toBe('/account/choose-password')
      })

      await test.step('APP-PAGES-AUTH-048: the set password gives way to a focused status message linking to sign-in', async () => {
        await page.locator('#new-password-form input[type="password"]').fill(NEW_PASSWORD)
        await page.locator('#new-password-form button[type="submit"]').click()
        const done = page.getByRole('status').filter({ hasText: 'Your password is set.' })
        await expect(done).toHaveText(/^Your password is set\. Use it to sign in\./)
        await expect(done).toBeFocused()
        await expect(done.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute(
          'href',
          '/sign-in'
        )
        await expect(page.locator('#new-password-form input[type="password"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-AUTH-044: the new password signs in and the old one is refused', async () => {
        await expect
          .poll(async () =>
            signIn({ email, password: NEW_PASSWORD }).then(
              () => true,
              () => false
            )
          )
          .toBe(true)
        await expect(signIn({ email, password: CLIENT_PASSWORD })).rejects.toThrow()
      })

      await test.step('APP-PAGES-AUTH-043: with no setNewPassword page the link lands on /reset-password/new', async () => {
        await startServerWithSchema(clientPortal(undefined), { freshDatabase: true })
        const other = mailpit.email('lea.dubreuil')
        await signUp({ email: other, password: CLIENT_PASSWORD, name: 'Léa Dubreuil' })
        expect(await requestResetFromPage(page, other)).toBe('/reset-password/new')
      })
    }
  )
})
