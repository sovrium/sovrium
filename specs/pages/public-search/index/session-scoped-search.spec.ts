/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Public-pages Search — Session-scoped search
 *
 * Source: docs/user-stories/as-developer/pages/public-search/index.md
 * User Story: US-PAGES-PUBLIC-SEARCH-010
 *
 * A page-scope `search-input` searches the prebuilt static index, which holds
 * public pages only and is served as a file to anyone. `index: 'session'` points
 * the same box at the pages the CALLER may open, answered by the server at
 * `GET /api/search/pages?q=` and filtered per caller through the router's own
 * page-access check.
 *
 * The fixture is an intranet: public product docs and an About page, a staff
 * handbook and a staff directory any signed-in reader may open, and a
 * leadership handbook and board minutes restricted to admins. One word, "EUR",
 * occurs on a page of every audience, so a single query separates them:
 *
 *   | Page                   | Audience      | Where "EUR" occurs     |
 *   | ---------------------- | ------------- | ---------------------- |
 *   | About Northwind        | anyone        | body                   |
 *   | Travel Expense Limits  | signed in     | body (markdown)        |
 *   | Staff Directory        | signed in     | body                   |
 *   | Salary Bands 2026      | admin         | body (markdown)        |
 *   | Board Minutes          | admin         | body                   |
 *
 * SESSION-004 and SESSION-005 are guards: the static index holds public pages only, and a box with
 * no `index` searches it. A session box widens neither.
 */

const SEARCH_ISLAND = '[data-island="search-input"]'
const SEARCH_INPUT = `${SEARCH_ISLAND} input[type="search"]`
const RESULTS_PANEL = `${SEARCH_ISLAND} [role="listbox"]`
const RESULT_OPTION = `${SEARCH_ISLAND} [role="option"]`

/** The one word every audience's pages carry — see the table in the header. */
const SHARED_QUERY = 'EUR'

/** Everything a visitor who is not signed in must never read, in any response. */
const SIGNED_IN_ONLY_TEXT = [
  'Travel Expense Limits',
  '/handbook/',
  'Hotel nights',
  'Staff Directory',
  '/staff-directory',
  'company card',
] as const

/** Everything only an admin may read. */
const ADMIN_ONLY_TEXT = [
  'Salary Bands 2026',
  '/leadership/',
  '58,000',
  'Board Minutes',
  '/board-minutes',
  'Rotterdam',
] as const

const MEMBER = {
  email: 'lea.martin@northwind.example',
  password: 'MemberPass123!',
  name: 'Lea Martin',
}
const ADMIN = {
  email: 'omar.haddad@northwind.example',
  password: 'AdminPass123!',
  name: 'Omar Haddad',
}

const INTRANET_APP = {
  name: 'northwind-intranet',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      components: [
        { type: 'text', element: 'h1', content: 'Northwind Intranet' },
        {
          type: 'search-input',
          scope: 'page',
          index: 'session',
          placeholder: 'Search the intranet...',
        },
      ],
    },
    {
      id: 'public-search',
      name: 'public-search',
      path: '/public-search',
      components: [
        { type: 'text', element: 'h1', content: 'Search our public pages' },
        { type: 'search-input', scope: 'page', placeholder: 'Search public pages...' },
      ],
    },
    {
      id: 'about',
      name: 'about',
      path: '/about',
      meta: { title: 'About Northwind' },
      components: [
        { type: 'text', element: 'h1', content: 'About Northwind' },
        {
          type: 'text',
          element: 'p',
          content:
            'Northwind builds cargo bicycles in Lyon. Every price we quote is in EUR, VAT included.',
        },
      ],
    },
    {
      id: 'docs',
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/docs', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
    },
    {
      id: 'handbook',
      name: 'handbook',
      path: '/handbook/:slug',
      access: 'authenticated',
      components: [],
      contentDir: { directory: 'specs/fixtures/content/handbook-internal', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
    },
    {
      id: 'leadership',
      name: 'leadership',
      path: '/leadership/:slug',
      access: ['admin'],
      components: [],
      contentDir: { directory: 'specs/fixtures/content/handbook-leadership', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
    },
    {
      id: 'staff-directory',
      name: 'staff-directory',
      path: '/staff-directory',
      access: 'authenticated',
      meta: { title: 'Staff Directory' },
      components: [
        { type: 'text', element: 'h1', content: 'Staff Directory' },
        {
          type: 'text',
          element: 'p',
          content: 'Desk extensions for every team, and who holds a EUR company card.',
        },
      ],
    },
    {
      id: 'board-minutes',
      name: 'board-minutes',
      path: '/board-minutes',
      access: ['admin'],
      meta: { title: 'Board Minutes' },
      components: [
        { type: 'text', element: 'h1', content: 'Board Minutes' },
        {
          type: 'text',
          element: 'p',
          content: 'The board approved the Rotterdam warehouse lease at 9,400 EUR a month.',
        },
      ],
    },
  ],
} as const

/** The server's answer to a session-scope query, as raw text, for the caller on `page`. */
const searchPagesAs = async (page: Page, query: string): Promise<string> => {
  const response = await page.request.get(`/api/search/pages?q=${encodeURIComponent(query)}`)
  expect(response.status()).toBe(200)
  return response.text()
}

const expectNoneOf = (haystack: string, needles: readonly string[]): void => {
  for (const needle of needles) expect(haystack).not.toContain(needle)
}

/**
 * The Corvel handbook behind a session search box. "expense" is in the TITLE
 * of the expense policy, and three times in the BODY of the first-week guide,
 * which sorts first in the collection. The two managers' articles declare
 * `access: [admin]` in their frontmatter.
 */
const CORVEL_APP = {
  name: 'corvel-handbook',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      access: 'authenticated' as const,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'The Corvel handbook' },
        {
          type: 'search-input' as const,
          scope: 'page' as const,
          index: 'session' as const,
          placeholder: 'Search the handbook...',
        },
      ],
    },
    {
      id: 'kb',
      name: 'kb',
      path: '/kb/:path*',
      access: 'authenticated' as const,
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/corvel-handbook',
        slugFrom: 'filepath' as const,
        sort: { field: 'order', direction: 'asc' as const },
      },
      markdown: { layout: 'docs' as const },
    },
  ],
}

/** The titles of a session search answer, in the order the server ranked them. */
const rankedTitles = async (page: Page, query: string): Promise<readonly string[]> =>
  (JSON.parse(await searchPagesAs(page, query)) as readonly { title: string }[]).map(
    (hit) => hit.title
  )

test.describe('US-PAGES-PUBLIC-SEARCH-010: Session-scoped search', () => {
  test(
    'APP-PUBLIC-SEARCH-SESSION-001: a signed-in reader finds the gated article and the gated page their role may open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedMember, page }) => {
      // GIVEN: the intranet, and a member signed in
      await startServerWithSchema(INTRANET_APP)
      await createAuthenticatedMember(MEMBER)

      // WHEN: the member asks the session index for the shared word
      const body = await searchPagesAs(page, SHARED_QUERY)

      // THEN: the answer carries the handbook article and the staff directory,
      // with the URLs they live at, beside the public About page
      expect(body).toContain('Travel Expense Limits')
      expect(body).toContain('/handbook/travel-expenses')
      expect(body).toContain('Staff Directory')
      expect(body).toContain('/staff-directory')
      expect(body).toContain('About Northwind')

      // WHEN: the member types the same word into the intranet search box
      await page.goto('/')
      await waitForIslandReady(page, SEARCH_ISLAND)
      await page.locator(SEARCH_INPUT).fill(SHARED_QUERY)

      // THEN: the results panel lists the gated article and the gated page
      await expect(page.locator(RESULTS_PANEL)).toBeVisible()
      await expect(
        page.locator(RESULT_OPTION).filter({ hasText: 'Travel Expense Limits' })
      ).toHaveCount(1)
      await expect(page.locator(RESULT_OPTION).filter({ hasText: 'Staff Directory' })).toHaveCount(
        1
      )
    }
  )

  test(
    'APP-PUBLIC-SEARCH-SESSION-002: a visitor who is not signed in gets only public pages from the same box',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the intranet, and a visitor with no session
      await startServerWithSchema(INTRANET_APP)

      // WHEN: the visitor asks the session index for the shared word
      const body = await searchPagesAs(page, SHARED_QUERY)

      // THEN: the public About page answers (the index searched), and not one
      // title, path or body word of a gated page is in the response
      expect(body).toContain('About Northwind')
      expectNoneOf(body, SIGNED_IN_ONLY_TEXT)
      expectNoneOf(body, ADMIN_ONLY_TEXT)

      // WHEN: the visitor types the same word into the intranet search box
      await page.goto('/')
      await waitForIslandReady(page, SEARCH_ISLAND)
      await page.locator(SEARCH_INPUT).fill(SHARED_QUERY)

      // THEN: exactly one result, the public page — and the page itself,
      // island props included, carries nothing gated either
      await expect(page.locator(RESULTS_PANEL)).toBeVisible()
      await expect(page.locator(RESULT_OPTION)).toHaveCount(1)
      await expect(page.locator(RESULT_OPTION).first()).toContainText('About Northwind')
      const html = await page.content()
      expectNoneOf(html, SIGNED_IN_ONLY_TEXT)
      expectNoneOf(html, ADMIN_ONLY_TEXT)
    }
  )

  test(
    'APP-PUBLIC-SEARCH-SESSION-003: a member finds nothing restricted to admins, while an admin finds it with the same words',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      page,
    }) => {
      // GIVEN: the intranet, and a member signed in
      await startServerWithSchema(INTRANET_APP)
      await createAuthenticatedMember(MEMBER)

      // WHEN: the member asks the session index for the shared word
      const memberBody = await searchPagesAs(page, SHARED_QUERY)

      // THEN: the article members may read is there, the admin-only ones are not —
      // the filter follows the role, not merely whether someone is signed in
      expect(memberBody).toContain('Travel Expense Limits')
      expectNoneOf(memberBody, ADMIN_ONLY_TEXT)

      // WHEN: an admin signs in and asks the same question
      await createAuthenticatedAdmin(ADMIN)
      const adminBody = await searchPagesAs(page, SHARED_QUERY)

      // THEN: the admin-only article and page answer — they were indexed all
      // along, and only the member's role kept them out
      expect(adminBody).toContain('Salary Bands 2026')
      expect(adminBody).toContain('/leadership/salary-bands')
      expect(adminBody).toContain('Board Minutes')
      expect(adminBody).toContain('Travel Expense Limits')
    }
  )

  test(
    'APP-PUBLIC-SEARCH-SESSION-004: the static search index served to anyone still holds public pages only',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the intranet, with a session box AND a public box configured
      await startServerWithSchema(INTRANET_APP)

      // WHEN: anyone fetches the static index file
      const response = await page.request.get('/sovrium-search/index.json')
      expect(response.status()).toBe(200)
      const bytes = await response.text()

      // THEN: it indexes the public About page, and not one gated word
      expect(bytes).toContain('About Northwind')
      expectNoneOf(bytes, SIGNED_IN_ONLY_TEXT)
      expectNoneOf(bytes, ADMIN_ONLY_TEXT)
    }
  )

  test(
    'APP-PUBLIC-SEARCH-SESSION-005: a page search box with no index keeps searching public pages only, whoever is signed in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: the intranet, and an admin signed in — the reader who may open everything
      await startServerWithSchema(INTRANET_APP)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin types the shared word into the PUBLIC search box
      await page.goto('/public-search')
      await waitForIslandReady(page, SEARCH_ISLAND)
      await page.locator(SEARCH_INPUT).fill(SHARED_QUERY)

      // THEN: the box answers from the public index — one result, the About page, however much the
      // reader may open
      await expect(page.locator(RESULTS_PANEL)).toBeVisible()
      await expect(page.locator(RESULT_OPTION)).toHaveCount(1)
      await expect(page.locator(RESULT_OPTION).first()).toContainText('About Northwind')
    }
  )

  test(
    'APP-PUBLIC-SEARCH-SESSION-006: validate refuses an index outside public and session and names the accepted values',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a config asking a page search box for an index that does not
      // exist. Written as YAML on disk because the typed config cannot express it.
      const configPath = await createTempConfigFile(
        [
          'name: northwind-intranet',
          'pages:',
          '  - name: home',
          '    path: /',
          '    components:',
          '      - type: search-input',
          '        scope: page',
          '        index: everyone',
          '',
        ].join('\n'),
        'yaml'
      )

      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it is refused at the index, naming the value written and the
        // two accepted — not as an unknown property, which would mean the
        // option does not exist at all
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('Validation failed')
        expect(result.stderr).toContain('everyone')
        expect(result.stderr).toMatch(/"public"[\s\S]*"session"/)
        expect(result.stderr).toMatch(/\bindex\b/)
        expect(result.stderr).not.toContain('Unknown property')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE workflow over the six @spec tests above
  // ==========================================================================

  test(
    'APP-PUBLIC-SEARCH-SESSION-REGRESSION: a visitor, a member and an admin each search the intranet and find exactly the pages they may open',
    { tag: '@regression' },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      page,
    }) => {
      // GIVEN: the intranet, booted once for every audience
      await startServerWithSchema(INTRANET_APP)

      await test.step('APP-PUBLIC-SEARCH-SESSION-006: validate refuses an index outside public and session', async () => {
        const configPath = await createTempConfigFile(
          [
            'name: northwind-intranet',
            'pages:',
            '  - name: home',
            '    path: /',
            '    components:',
            '      - type: search-input',
            '        scope: page',
            '        index: everyone',
            '',
          ].join('\n'),
          'yaml'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toMatch(/"public"[\s\S]*"session"/)
          expect(result.stderr).not.toContain('Unknown property')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-PUBLIC-SEARCH-SESSION-004: the static index holds public pages only', async () => {
        const response = await page.request.get('/sovrium-search/index.json')
        expect(response.status()).toBe(200)
        const bytes = await response.text()
        expect(bytes).toContain('About Northwind')
        expectNoneOf(bytes, SIGNED_IN_ONLY_TEXT)
        expectNoneOf(bytes, ADMIN_ONLY_TEXT)
      })

      await test.step('APP-PUBLIC-SEARCH-SESSION-002: a visitor who is not signed in gets only public pages', async () => {
        const body = await searchPagesAs(page, SHARED_QUERY)
        expect(body).toContain('About Northwind')
        expectNoneOf(body, SIGNED_IN_ONLY_TEXT)
        expectNoneOf(body, ADMIN_ONLY_TEXT)
        await page.goto('/')
        await waitForIslandReady(page, SEARCH_ISLAND)
        await page.locator(SEARCH_INPUT).fill(SHARED_QUERY)
        await expect(page.locator(RESULT_OPTION)).toHaveCount(1)
        await expect(page.locator(RESULT_OPTION).first()).toContainText('About Northwind')
      })

      await test.step('APP-PUBLIC-SEARCH-SESSION-001: a signed-in reader finds the gated article and page', async () => {
        await createAuthenticatedMember(MEMBER)
        const body = await searchPagesAs(page, SHARED_QUERY)
        expect(body).toContain('/handbook/travel-expenses')
        expect(body).toContain('/staff-directory')
        await page.goto('/')
        await waitForIslandReady(page, SEARCH_ISLAND)
        await page.locator(SEARCH_INPUT).fill(SHARED_QUERY)
        await expect(
          page.locator(RESULT_OPTION).filter({ hasText: 'Travel Expense Limits' })
        ).toHaveCount(1)
      })

      await test.step('APP-PUBLIC-SEARCH-SESSION-003: the member finds nothing admin-only, the admin does', async () => {
        expectNoneOf(await searchPagesAs(page, SHARED_QUERY), ADMIN_ONLY_TEXT)
        await createAuthenticatedAdmin(ADMIN)
        const adminBody = await searchPagesAs(page, SHARED_QUERY)
        expect(adminBody).toContain('Salary Bands 2026')
        expect(adminBody).toContain('Board Minutes')
      })

      await test.step('APP-PUBLIC-SEARCH-SESSION-005: a box with no index keeps searching public pages only', async () => {
        await page.goto('/public-search')
        await waitForIslandReady(page, SEARCH_ISLAND)
        await page.locator(SEARCH_INPUT).fill(SHARED_QUERY)
        await expect(page.locator(RESULT_OPTION)).toHaveCount(1)
        await expect(page.locator(RESULT_OPTION).first()).toContainText('About Northwind')
      })

      {
        await test.step('APP-PUBLIC-SEARCH-SESSION-REGRESSION-2: a handbook reader finds the policy by its name and never the managers folder', async () => {
          await startServerWithSchema(CORVEL_APP, { freshDatabase: true })
          await createAuthenticatedMember({
            email: 'lea.bernard@corvel.example',
            name: 'Léa Bernard',
          })
        })

        await test.step('APP-PUBLIC-SEARCH-SESSION-007: the titled article comes first', async () => {
          expect((await rankedTitles(page, 'expense'))[0]).toBe('Expense policy')
        })

        await test.step('APP-PUBLIC-SEARCH-SESSION-008: the managers folder stays out of her results', async () => {
          expectNoneOf(await searchPagesAs(page, 'hiring'), ['Hiring budget', '/kb/managers/'])
        })
      }
    }
  )

  test(
    'APP-PUBLIC-SEARCH-SESSION-007: a page whose title matches the query is ranked before pages that only mention it in their body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedMember, page }) => {
      // GIVEN: a reader of the handbook, where "expense" titles one article and
      // fills the body of another that sorts before it
      await startServerWithSchema(CORVEL_APP)
      await createAuthenticatedMember({ email: 'lea.bernard@corvel.example', name: 'Léa Bernard' })

      // WHEN: she searches "expense"
      const titles = await rankedTitles(page, 'expense')

      // THEN: both articles are found, the one titled "Expense policy" first
      expect(titles).toContain('Your first week')
      expect(titles[0]).toBe('Expense policy')
    }
  )

  test(
    'APP-PUBLIC-SEARCH-SESSION-008: an article gated by its frontmatter access is found only by the roles it names',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      page,
    }) => {
      // GIVEN: the handbook, whose managers' articles are for admins
      await startServerWithSchema(CORVEL_APP)

      // WHEN: a member searches for the hiring budget
      await createAuthenticatedMember({ email: 'lea.bernard@corvel.example', name: 'Léa Bernard' })
      const memberAnswer = await searchPagesAs(page, 'hiring')

      // THEN: nothing of it reaches her — no title, no path, no excerpt
      expectNoneOf(memberAnswer, ['Hiring budget', '/kb/managers/', 'director'])

      // WHEN: an admin searches the same word
      await createAuthenticatedAdmin({
        email: 'hannah.okafor@corvel.example',
        name: 'Hannah Okafor',
      })

      // THEN: she finds it
      expect(await rankedTitles(page, 'hiring')).toContain('Hiring budget')
    }
  )
})
