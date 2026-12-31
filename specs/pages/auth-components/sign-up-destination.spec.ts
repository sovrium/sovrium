/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for where a sign-up form sends its new account
 *
 * Source: docs/user-stories/as-developer/pages/auth-components/sign-up-destination.md
 * User Story: US-PAGES-AUTH-COMPONENTS-SIGN-UP-DESTINATION
 *
 * A sign-up form's `onSuccess.navigate` may read a value of the page's own
 * address with `$query.<name>`, so a choice a visitor made before signing up
 * (the role she picked) reaches the page she lands on. The value is
 * percent-encoded and the address stays on this site.
 *
 * A sub-story of US-PAGES-AUTH-COMPONENTS, which holds 50 criteria.
 */

/**
 * A volunteer site whose sign-up forms read their own page address: the join
 * form sends the new volunteer to `/welcome?role=$query.role`, and the next
 * form sends her to `/$query.next`, which a value starting with a slash
 * would turn into another site's address. APP-PAGES-AUTH-047.
 */
const signUpPage = (name: string, path: string, navigate: string) => ({
  name,
  path,
  meta: { lang: 'en-US', title: 'Join', description: 'Become a volunteer' },
  components: [
    {
      type: 'form' as const,
      props: { id: `${name}-form` },
      action: {
        type: 'auth' as const,
        method: 'signup' as const,
        strategy: 'email' as const,
        onSuccess: { navigate },
      },
    },
  ],
})

const QUERY_CARRYING_SIGN_UP_APP = {
  name: 'volunteer-site',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    signUpPage('join', '/join', '/welcome?role=$query.role'),
    signUpPage('next', '/next', '/$query.next'),
    {
      name: 'welcome',
      path: '/welcome',
      meta: { lang: 'en-US', title: 'Welcome', description: 'Welcome aboard' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Welcome aboard' }],
    },
  ],
}

test.describe('US-PAGES-AUTH-COMPONENTS-SIGN-UP-DESTINATION: where a sign-up form sends its new account', () => {
  test(
    'APP-PAGES-AUTH-047: a sign-up form carries a value of its page address into onSuccess.navigate with $query, encoded and on this site',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a volunteer site whose join page signs visitors up and sends
      //        them to the welcome page with the role they picked, and whose
      //        next page sends them wherever its address says
      await startServerWithSchema(QUERY_CARRYING_SIGN_UP_APP)
      await page.route(
        (url) => url.hostname === 'evil.example',
        (route) => route.abort()
      )
      const signUp = async (address: string, email: string) => {
        await page.context().clearCookies()
        await page.goto(address)
        await page.locator('#join-form input[type="email"]').fill(email)
        await page.locator('#join-form input[type="password"]').fill('VolunteerPass123')
        await page.locator('#join-form button[type="submit"]').click()
      }
      const landedOn = async (): Promise<URL> => {
        await page.waitForURL((url) => !url.pathname.startsWith('/join'))
        return new URL(page.url())
      }
      // WHEN: a visitor who picked the logistics role signs up
      await signUp('/join?role=logistics', 'lea@volunteers.example')

      // THEN: she lands on the welcome page with that role in its address
      const picked = await landedOn()
      expect(picked.pathname).toBe('/welcome')
      expect(picked.searchParams.get('role')).toBe('logistics')
      await expect(page.locator('h1')).toHaveText('Welcome aboard')

      // WHEN: a visitor who picked no role signs up
      await signUp('/join', 'omar@volunteers.example')

      // THEN: the missing value is an empty string, never the placeholder
      const none = await landedOn()
      expect(none.pathname).toBe('/welcome')
      expect(none.searchParams.get('role')).toBe('')
      expect(none.href).not.toContain('$query')

      // WHEN: a role value tries to add a parameter of its own
      await signUp(`/join?role=${encodeURIComponent('a&admin=1')}`, 'ines@volunteers.example')

      // THEN: it stays one encoded value of the role parameter
      const smuggled = await landedOn()
      expect(smuggled.searchParams.get('role')).toBe('a&admin=1')
      expect(smuggled.searchParams.has('admin')).toBe(false)

      // WHEN: the next page is given values that, written into its address
      //       as they are, would make it start with two slashes and leave the site
      for (const [next, email] of [
        ['/evil.example/steal', 'noor@volunteers.example'],
        ['\\evil.example/steal', 'sam@volunteers.example'],
      ] as const) {
        await page.context().clearCookies()
        await page.goto(`/next?next=${encodeURIComponent(next)}`)
        const origin = new URL(page.url()).origin
        await page.locator('#next-form input[type="email"]').fill(email)
        await page.locator('#next-form input[type="password"]').fill('VolunteerPass123')
        await page.locator('#next-form button[type="submit"]').click()
        await page.waitForURL((url) => !url.pathname.startsWith('/next'))

        // THEN: the reader stays on this site, never on the other one
        const landed = new URL(page.url())
        expect(landed.origin).toBe(origin)
        expect(landed.hostname).not.toBe('evil.example')
      }
    }
  )

  test(
    'APP-PAGES-AUTH-SIGN-UP-DESTINATION-REGRESSION: a volunteer signs up from the role she picked and lands on the welcome page with it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(QUERY_CARRYING_SIGN_UP_APP)

      await test.step('APP-PAGES-AUTH-047: the picked role reaches onSuccess.navigate, encoded and on this site', async () => {
        await page.goto('/join?role=logistics')
        await page.locator('#join-form input[type="email"]').fill('lea@volunteers.example')
        await page.locator('#join-form input[type="password"]').fill('VolunteerPass123')
        await page.locator('#join-form button[type="submit"]').click()
        await page.waitForURL((url) => url.pathname === '/welcome')
        expect(new URL(page.url()).searchParams.get('role')).toBe('logistics')
        await expect(page.locator('h1')).toHaveText('Welcome aboard')
      })
    }
  )
})
