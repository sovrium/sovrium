/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { recordAnswers, waitForAnswer } from '@/specs/helpers/first-answers'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for one search box over several tables, its results grouped by table.
 *
 * Source: docs/user-stories/as-developer/pages/search/index.md
 * User Story: US-PAGES-SEARCH-008
 *
 * A `search-input` declaring `scope: records` and `tables` searches the
 * records of those tables and lists what it finds below itself, one group per
 * table, in the order of `tables`, each headed by the table's own plural label
 * in the page's language. Each group is what the table's records search answers
 * this reader: the first five records and the true total. A table she may not
 * read is never shown nor named. The box answers through
 * `GET /api/search/records?q=&tables=`.
 *
 * The command palette's search is an overlay (`specs/pages/command-search/`), and the page-scope
 * box searches pages (`specs/pages/public-search/`).
 *
 * The fixture is a payment provider's help centre: guides and questions anyone
 * may read, and internal notes only admins may read. "refund" occurs in all
 * three:
 *
 *   | Table          | Who reads it | Records holding "refund"    |
 *   | -------------- | ------------ | --------------------------- |
 *   | guides         | anyone       | 12 (one with its own page)  |
 *   | questions      | anyone       | 1                           |
 *   | internal_notes | admins       | 1                           |
 */

const HELP_CENTRE = {
  name: 'help-centre',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'tables.guides': 'Guides', 'tables.questions': 'Questions' },
      fr: { 'tables.guides': 'Guides pratiques', 'tables.questions': 'Questions fréquentes' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'guides',
      labelPlural: '$t:tables.guides',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: { read: 'all' },
    },
    {
      id: 2,
      name: 'questions',
      labelPlural: '$t:tables.questions',
      fields: [{ id: 1, name: 'question', type: 'single-line-text', required: true }],
      permissions: { read: 'all' },
    },
    {
      id: 3,
      name: 'internal_notes',
      labelPlural: 'Internal notes',
      fields: [{ id: 1, name: 'subject', type: 'single-line-text', required: true }],
      permissions: { read: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'help',
      path: '/help',
      meta: { lang: 'en-GB', title: 'Help centre', description: 'Find a guide or an answer' },
      components: [
        { type: 'text', element: 'h1', content: 'How can we help?' },
        {
          type: 'search-input',
          props: { id: 'help-search' },
          scope: 'records',
          tables: ['guides', 'questions', 'internal_notes'],
          placeholder: 'Search the help centre',
        },
      ],
    },
    {
      name: 'guide',
      path: '/guides/:id',
      meta: { lang: 'en-GB', title: 'Guide', description: 'One help-centre guide' },
      dataSource: { table: 'guides', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', props: { id: 'guide-title' }, content: '$record.title' },
      ],
    },
  ],
} as const

/** The one guide with a page a test opens, and the one question that matches. */
const CARD_REFUND_GUIDE = 'Refund a card payment'
const REFUND_QUESTION = 'Can I get a refund after 30 days?'
const INTERNAL_NOTE = 'Refund fraud pattern, March review'

/** Twelve guides about refunds, three that are not, two questions and one internal note. */
const seedHelpCentre = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  const refundGuides = [
    CARD_REFUND_GUIDE,
    ...Array.from({ length: 11 }, (_, index) => `Refund case study ${index + 1}`),
  ]
  const otherGuides = ['Change your billing address', 'Export your invoices', 'Close your account']
  await executeQuery(
    `INSERT INTO guides (title) VALUES ${[...refundGuides, ...otherGuides].map((title) => `('${title}')`).join(', ')}`
  )
  await executeQuery(
    `INSERT INTO questions (question) VALUES ('${REFUND_QUESTION}'), ('How do I change my email?')`
  )
  await executeQuery(`INSERT INTO internal_notes (subject) VALUES ('${INTERNAL_NOTE}')`)
}

const SEARCH_BOX = '#help-search'
const PLACEHOLDER = 'Search the help centre'

/** The box's input, by the words it shows: a search box or a combobox alike. */
const searchField = (page: Page) => page.locator(SEARCH_BOX).getByPlaceholder(PLACEHOLDER)

/**
 * The result groups drawn below the box: every element of role `group` in it
 * except the input group that holds the field itself.
 */
const resultGroups = (page: Page) =>
  page
    .locator(SEARCH_BOX)
    .getByRole('group')
    .filter({ hasNot: page.getByPlaceholder(PLACEHOLDER) })

/** The grouped search's read, whichever door brings its answer. */
const GROUPED_READ = '/api/search/records'

/** Type a query into the help-centre box and wait for its answer, by any door. */
const searchFor = async (page: Page, query: string): Promise<void> => {
  const answered = waitForAnswer(page, (path) => path === GROUPED_READ)
  await searchField(page).fill(query)
  const answer = await answered
  expect(answer.status).toBe(200)
  expect(answer.query['q']).toBe(query)
}

interface GroupedAnswer {
  readonly query: string
  readonly groups: readonly {
    readonly table: string
    readonly total: number
    readonly records: readonly {
      readonly id: string
      readonly title: string
      readonly href?: string
    }[]
  }[]
}

/**
 * Answer every grouped read for `query` with `refusal` (a status and its
 * headers, or a dropped connection), counting how often it was asked.
 */
const refuseGroupedReads = async (
  page: Page,
  query: string,
  refusal: { readonly status: number; readonly headers?: Record<string, string> } | 'network'
): Promise<{ readonly asked: () => number }> => {
  const state = { asked: 0 }
  await page.route(
    (url) => url.pathname === GROUPED_READ && url.searchParams.get('q') === query,
    async (route) => {
      state.asked += 1
      if (refusal === 'network') return route.abort('connectionfailed')
      return route.fulfill({
        status: refusal.status,
        headers: { 'content-type': 'application/json', ...refusal.headers },
        body: JSON.stringify({ success: false, error: 'refused' }),
      })
    }
  )
  return { asked: () => state.asked }
}

/** APP-SEARCH-GROUPED-009: a refused search never reads as "nothing matched". */
const expectRefusedSearchesKeepTheirAnswer = async (page: Page): Promise<void> => {
  const box = page.locator(SEARCH_BOX)
  const field = searchField(page)

  // GIVEN: A search that found guides and questions (the control)
  await page.goto('/help')
  await searchFor(page, 'refund')
  await expect(resultGroups(page)).toHaveCount(2)

  // WHEN: The next search is answered busy, with a wait to honour
  const busy = await refuseGroupedReads(page, 'card payment', {
    status: 503,
    headers: { 'Retry-After': '1' },
  })
  await field.fill('card payment')

  // THEN: The last groups stay on screen, marked paused, never "No results"
  await expect(box.getByText('Updating paused')).toBeVisible()
  await expect(resultGroups(page)).toHaveCount(2)
  await expect(box.getByText(/No results/)).toHaveCount(0)

  // AND: The box asked again by itself after the wait, then offers Retry
  await expect.poll(busy.asked, { timeout: 10_000 }).toBeGreaterThanOrEqual(2)
  await expect(box.getByRole('button', { name: 'Retry' })).toBeVisible()
  await expect(resultGroups(page)).toHaveCount(2)

  // WHEN: The next search is refused for its rate
  await refuseGroupedReads(page, 'export', { status: 429, headers: { 'Retry-After': '30' } })
  await field.fill('export')

  // THEN: The last groups stay, with the rate sentence and Retry, never "No results"
  await expect(box.getByRole('alert')).toHaveText(/Too many requests\. Wait a moment, then retry\./)
  await expect(box.getByRole('button', { name: 'Retry' })).toBeVisible()
  await expect(resultGroups(page)).toHaveCount(2)
  await expect(box.getByText(/No results/)).toHaveCount(0)

  // WHEN: The next search never reaches the server
  await refuseGroupedReads(page, 'close', 'network')
  await field.fill('close')

  // THEN: The box says the records could not be loaded, with Retry, never "No results"
  await expect(box.getByRole('alert')).toHaveText(/Couldn’t load records\./)
  await expect(box.getByText(/No results/)).toHaveCount(0)

  // WHEN: The connection is back and the reader presses Retry
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await box.getByRole('button', { name: 'Retry' }).click()

  // THEN: The answer replaces the notice: the guide about closing an account
  await expect(
    box.getByRole('group', { name: 'Guides' }).getByText('Close your account')
  ).toBeVisible()
  await expect(box.getByRole('alert')).toHaveCount(0)
}

/** The grouped answer for `query` over `tables`, for the caller of `request`. */
const askGrouped = async (
  request: APIRequestContext,
  query: string,
  tables: readonly string[]
): Promise<{ readonly status: number; readonly text: string }> => {
  const params = new URLSearchParams({ q: query, tables: tables.join(',') })
  const response = await request.get(`/api/search/records?${params.toString()}`)
  return { status: response.status(), text: await response.text() }
}

/** A password long enough for the engine to accept it as a table's read password. */
const CLUB_PASSWORD = 'oars-and-riggers-2026'

/** A club site with no sign-in: members behind a page password, regattas for everyone. */
const CLUB_SEARCH = {
  name: 'rowing-club',
  env: [{ key: 'MEMBERS_PASSWORD', description: 'Password of the members area', required: true }],
  tables: [
    {
      id: 1,
      name: 'members',
      labelPlural: 'Members',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'crew', type: 'single-line-text' },
      ],
      permissions: { readPassword: '$env.MEMBERS_PASSWORD' },
    },
    {
      id: 2,
      name: 'regattas',
      labelPlural: 'Regattas',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'members',
      path: '/members',
      meta: { lang: 'en-GB', title: 'Members', description: 'The club directory' },
      access: { require: 'all', password: '$env.MEMBERS_PASSWORD' },
      components: [{ type: 'text', element: 'h1', content: 'Members' }],
    },
    {
      name: 'search',
      path: '/search',
      meta: { lang: 'en-GB', title: 'Search', description: 'Search the club' },
      components: [
        {
          type: 'search-input',
          props: { id: 'club-search' },
          scope: 'records',
          tables: ['regattas', 'members'],
          placeholder: 'Search the club',
        },
      ],
    },
  ],
} as const

/** The help centre whose one page holds a records box declaring `box`. */
const withBox = (box: Record<string, unknown>) => ({
  ...HELP_CENTRE,
  pages: [
    {
      name: 'help',
      path: '/help',
      components: [{ type: 'search-input' as const, scope: 'records' as const, ...box }],
    },
  ],
})

test.describe('US-PAGES-SEARCH-008: Search several tables, grouped by table', () => {
  test(
    'APP-SEARCH-GROUPED-001: should show the records of two tables matching a query in one list below the box, grouped by table in the declared order, each group headed by its table label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The help centre, opened by a visitor
      await startServerWithSchema(HELP_CENTRE)
      await seedHelpCentre(executeQuery)
      await page.goto('/help')

      // WHEN: The visitor searches "refund"
      await searchFor(page, 'refund')

      // THEN: One list below the box holds two groups, guides first as declared
      const box = page.locator(SEARCH_BOX)
      const groups = resultGroups(page)
      await expect(groups).toHaveCount(2)
      await expect(groups.nth(0)).toHaveAccessibleName('Guides')
      await expect(groups.nth(1)).toHaveAccessibleName('Questions')

      // AND: The guides group lists its first five matches and says there are twelve
      const guides = page.locator(SEARCH_BOX).getByRole('group', { name: 'Guides' })
      await expect(guides.getByText(/^Refund /)).toHaveCount(5)
      await expect(guides).toContainText('12')

      // AND: The questions group lists the one matching question, by its title
      const questions = page.locator(SEARCH_BOX).getByRole('group', { name: 'Questions' })
      await expect(questions.getByText(REFUND_QUESTION)).toBeVisible()

      // AND: Nothing that does not match is listed
      await expect(box.getByText('Export your invoices')).toHaveCount(0)
      await expect(box.getByText('How do I change my email?')).toHaveCount(0)
    }
  )

  test(
    'APP-SEARCH-GROUPED-002: should give no group to a table the reader may not read, and never name it in the page or in an answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      page,
    }) => {
      // GIVEN: The help centre, whose box names the internal notes only admins read
      await startServerWithSchema(HELP_CENTRE)
      await seedHelpCentre(executeQuery)

      // WHEN: A member opens the page and searches "refund"
      await createAuthenticatedMember({ email: 'support-agent@example.com' })
      const response = await page.goto('/help')
      const html = (await response?.text()) ?? ''
      await searchFor(page, 'refund')

      // THEN: She sees the guides and the questions, and no third group
      const box = page.locator(SEARCH_BOX)
      await expect(resultGroups(page)).toHaveCount(2)
      await expect(box.getByText(INTERNAL_NOTE)).toHaveCount(0)

      // AND: Neither the page she was sent nor the answer names the table or its label
      for (const name of ['internal_notes', 'Internal notes']) expect(html).not.toContain(name)
      const answer = await askGrouped(page.request, 'refund', ['guides', 'internal_notes'])
      expect(answer.status).toBe(200)
      expect(answer.text).toContain(CARD_REFUND_GUIDE)
      for (const name of ['internal_notes', 'Internal notes', INTERNAL_NOTE]) {
        expect(answer.text).not.toContain(name)
      }

      // WHEN: An admin, who reads the notes, searches the same word (the positive control)
      await signOut()
      await createAuthenticatedAdmin({ email: 'support-lead@example.com' })
      await page.goto('/help')
      await searchFor(page, 'refund')

      // THEN: He sees a third group, the internal notes, after the two declared before it
      const groups = resultGroups(page)
      await expect(groups).toHaveCount(3)
      await expect(groups.nth(2)).toHaveAccessibleName('Internal notes')
      await expect(groups.nth(2).getByText(INTERNAL_NOTE)).toBeVisible()
    }
  )

  test(
    'APP-SEARCH-GROUPED-003: should show one empty state for the whole box, announced, when nothing matches',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The help centre, opened by a visitor
      await startServerWithSchema(HELP_CENTRE)
      await seedHelpCentre(executeQuery)
      await page.goto('/help')
      const box = page.locator(SEARCH_BOX)

      // AND: A search that matches draws its groups (the control)
      await searchFor(page, 'refund')
      await expect(resultGroups(page)).toHaveCount(2)

      // WHEN: The visitor searches a word no table holds
      await searchFor(page, 'chargeback')

      // THEN: No group is left, and one status says nothing matched, once for the whole box
      await expect(resultGroups(page)).toHaveCount(0)
      await expect(box.getByRole('status')).toHaveCount(1)
      await expect(box.getByRole('status')).toHaveText('No results for “chargeback”')
    }
  )

  test(
    "APP-SEARCH-GROUPED-004: should open the record's page when the reader chooses a record",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The help centre, whose guides each have a page
      await startServerWithSchema(HELP_CENTRE)
      await seedHelpCentre(executeQuery)
      await page.goto('/help')
      await searchFor(page, 'card payment')

      // WHEN: The visitor chooses the card refund guide
      await page.locator(SEARCH_BOX).getByText(CARD_REFUND_GUIDE).click()

      // THEN: The guide's own page opens, showing that guide
      await expect(page).toHaveURL(/\/guides\/[^/]+$/)
      await expect(page.locator('#guide-title')).toHaveText(CARD_REFUND_GUIDE)
    }
  )

  test(
    "APP-SEARCH-GROUPED-005: should name each group and say what it found in the page's language",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The help centre in French
      await startServerWithSchema(HELP_CENTRE)
      await seedHelpCentre(executeQuery)
      await page.goto('/fr/help')
      const box = page.locator(SEARCH_BOX)

      // WHEN: The visitor searches "refund"
      await searchFor(page, 'refund')

      // THEN: Each group is named for assistive technology by its table's French label
      await expect(
        page.locator(SEARCH_BOX).getByRole('group', { name: 'Guides pratiques' })
      ).toBeVisible()
      await expect(
        page.locator(SEARCH_BOX).getByRole('group', { name: 'Questions fréquentes' })
      ).toBeVisible()

      // WHEN: The visitor searches a word no table holds
      await searchFor(page, 'chargeback')

      // THEN: The empty state is announced in French
      await expect(box.getByRole('status')).toHaveText('Aucun résultat pour « chargeback »')
    }
  )

  test(
    'APP-SEARCH-GROUPED-006: should refuse at load a records box without tables, or naming a table the app does not declare, naming what is missing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A records box that names no table
      // WHEN: The config is loaded
      // THEN: It is refused, saying the box needs its tables
      await expect(startServerWithSchema(withBox({}))).rejects.toThrow(
        /scope: records[\s\S]*tables/
      )

      // GIVEN: A records box naming "faqs", a table the app does not declare
      // WHEN: The config is loaded
      // THEN: It is refused, naming the missing table
      await expect(startServerWithSchema(withBox({ tables: ['guides', 'faqs'] }))).rejects.toThrow(
        /faqs/
      )

      // GIVEN: The same box naming only declared tables (the control)
      // WHEN: The config is loaded
      // THEN: It boots
      await startServerWithSchema(withBox({ tables: ['guides', 'questions'] }))
    }
  )

  test(
    'APP-SEARCH-GROUPED-007: should send no search and draw no group when the page opens',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The help centre, and a watch on every answer the grouped search
      // brings to the page, by any door (the page's data block included)
      await startServerWithSchema(HELP_CENTRE)
      await seedHelpCentre(executeQuery)
      const watch = recordAnswers(page, (path) => path === GROUPED_READ)

      // WHEN: A visitor opens the page and leaves the box empty
      await page.goto('/help')
      await expect(searchField(page)).toBeVisible()
      await page.waitForTimeout(600)

      // THEN: Nothing was read for the box and nothing is drawn
      expect(await watch.answers()).toEqual([])
      await expect(resultGroups(page)).toHaveCount(0)

      // AND: Typing does read (the control: the watch sees the box's answers)
      await searchFor(page, 'refund')
      expect((await watch.answers()).map((answer) => answer.query['q'])).toEqual(['refund'])
    }
  )

  test(
    'API-SEARCH-RECORDS-001: should list in each group the first five matching records and the true total the reader may read, the groups in the order asked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The help centre, asked by a visitor
      await startServerWithSchema(HELP_CENTRE)
      await seedHelpCentre(executeQuery)

      // WHEN: The visitor asks for "refund" in the questions, then the guides
      const answer = await askGrouped(page.request, 'refund', ['questions', 'guides'])

      // THEN: Two groups, in the order asked
      expect(answer.status).toBe(200)
      const body = JSON.parse(answer.text) as GroupedAnswer
      expect(body.query).toBe('refund')
      expect(body.groups.map((group) => group.table)).toEqual(['questions', 'guides'])

      // AND: Each total is what the database holds, and each window at most five records
      const counted = (await executeQuery(
        "SELECT COUNT(*) AS n FROM guides WHERE LOWER(title) LIKE '%refund%'"
      )) as { readonly rows: readonly { readonly n: number | string }[] }
      const [questions, guides] = body.groups
      expect(guides!.total).toBe(Number(counted.rows[0]!.n))
      expect(guides!.total).toBe(12)
      expect(guides!.records).toHaveLength(5)
      expect(questions!.total).toBe(1)
      expect(questions!.records.map((record) => record.title)).toEqual([REFUND_QUESTION])

      // AND: A guide links to its page; a question, whose table has none, does not
      expect(guides!.records.every((record) => /^\/guides\/[^/]+$/.test(record.href ?? ''))).toBe(
        true
      )
      expect(questions!.records[0]!.href).toBeUndefined()
    }
  )

  test(
    'API-SEARCH-RECORDS-002: should refuse a query over 200 characters or more than ten tables, answer no group to a one-letter query, and answer an unknown table as a hidden one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The help centre, asked by a visitor
      await startServerWithSchema(HELP_CENTRE)
      await seedHelpCentre(executeQuery)

      // WHEN: The query is longer than 200 characters
      // THEN: It is refused before any read
      expect((await askGrouped(page.request, 'r'.repeat(201), ['guides'])).status).toBe(400)

      // WHEN: Eleven tables are asked
      // THEN: It is refused
      const eleven = Array.from({ length: 11 }, () => 'guides')
      expect((await askGrouped(page.request, 'refund', eleven)).status).toBe(400)

      // WHEN: The query is one letter
      // THEN: It answers no group, without an error
      const short = await askGrouped(page.request, 'r', ['guides'])
      expect(short.status).toBe(200)
      expect((JSON.parse(short.text) as GroupedAnswer).groups).toEqual([])

      // WHEN: A table that does not exist and one the visitor may not read are asked
      const unknown = await askGrouped(page.request, 'refund', ['refund_policies'])
      const hidden = await askGrouped(page.request, 'refund', ['internal_notes'])

      // THEN: Both answer alike, with no group: the endpoint confirms neither
      expect(unknown.status).toBe(200)
      expect(hidden.status).toBe(200)
      expect(JSON.parse(unknown.text)).toEqual({ query: 'refund', groups: [] })
      expect(JSON.parse(hidden.text)).toEqual({ query: 'refund', groups: [] })
    }
  )

  test(
    'APP-SEARCH-GROUPED-008: should give a group to a table the reader may read only through a password she has typed on the site',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: A rowing club whose members directory opens to whoever typed the
      // members password, and whose search box names the regattas and the members
      await startServerWithSchema(CLUB_SEARCH, { env: { MEMBERS_PASSWORD: CLUB_PASSWORD } })
      await executeQuery(
        "INSERT INTO members (name, crew) VALUES ('Ines Garnier', 'Coxed four'), ('Tomas Lindqvist', 'Single scull')"
      )
      await executeQuery("INSERT INTO regattas (title) VALUES ('Spring Head of the River')")

      // AND: Before the password, a visitor searching a member's name finds nothing (the control)
      await page.goto('/search')
      const box = page.locator('#club-search')
      const answered = waitForAnswer(page, (path) => path === GROUPED_READ)
      await box.getByPlaceholder('Search the club').fill('Garnier')
      await answered
      await expect(box.getByRole('status')).toHaveText('No results for “Garnier”')

      // WHEN: She types the members password on the members page, then searches again
      await page.goto('/members')
      await page.getByLabel('Password').fill(CLUB_PASSWORD)
      await page.getByRole('button', { name: 'Unlock' }).click()
      await expect(page).toHaveURL(/\/members$/)
      await page.goto('/search')
      const again = waitForAnswer(page, (path) => path === GROUPED_READ)
      await page.locator('#club-search').getByPlaceholder('Search the club').fill('Garnier')
      await again

      // THEN: The box shows a Members group holding her, as the search answers her
      const members = page.locator('#club-search').getByRole('group', { name: 'Members' })
      await expect(members.getByText('Ines Garnier')).toBeVisible()
    }
  )

  test(
    'APP-SEARCH-GROUPED-009: should keep the last groups when a search is refused as busy or for its rate, say the records could not be loaded when it fails, and never show the empty state',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: The help centre, opened by a visitor
      await startServerWithSchema(HELP_CENTRE)
      await seedHelpCentre(executeQuery)

      // WHEN: The criterion helper refuses three searches in turn

      // THEN: See the criterion helper
      await expectRefusedSearchesKeepTheirAnswer(page)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // Every criterion of the file, end to end. The cost of the grouped search is pinned on both
  // engines in specs/records-api/query-cost.spec.ts (API-RECORDS-QUERY-COST-021).
  // ==========================================================================

  test(
    'APP-SEARCH-GROUPED-REGRESSION: a help-centre reader searches guides and questions from one box',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
      page,
    }) => {
      // GIVEN: The help centre, watched for the box's reads before the page opens
      await startServerWithSchema(HELP_CENTRE)
      await seedHelpCentre(executeQuery)
      const watch = recordAnswers(page, (path) => path === GROUPED_READ)

      await test.step('APP-SEARCH-GROUPED-007: the page opens with no search and no group', async () => {
        await page.goto('/help')
        await expect(searchField(page)).toBeVisible()
        await page.waitForTimeout(600)
        expect(await watch.answers()).toEqual([])
        await expect(resultGroups(page)).toHaveCount(0)
      })

      await test.step('APP-SEARCH-GROUPED-001: two tables answer in two groups, in order', async () => {
        await searchFor(page, 'refund')
        const groups = resultGroups(page)
        await expect(groups).toHaveCount(2)
        await expect(groups.nth(0)).toHaveAccessibleName('Guides')
        await expect(groups.nth(1)).toHaveAccessibleName('Questions')
        const guides = page.locator(SEARCH_BOX).getByRole('group', { name: 'Guides' })
        await expect(guides.getByText(/^Refund /)).toHaveCount(5)
        await expect(guides).toContainText('12')
      })

      await test.step('APP-SEARCH-GROUPED-003: nothing matched is one announced empty state', async () => {
        await searchFor(page, 'chargeback')
        const box = page.locator(SEARCH_BOX)
        await expect(resultGroups(page)).toHaveCount(0)
        await expect(box.getByRole('status')).toHaveText('No results for “chargeback”')
      })

      await test.step('APP-SEARCH-GROUPED-004: choosing a guide opens its page', async () => {
        await searchFor(page, 'card payment')
        await page.locator(SEARCH_BOX).getByText(CARD_REFUND_GUIDE).click()
        await expect(page).toHaveURL(/\/guides\/[^/]+$/)
        await expect(page.locator('#guide-title')).toHaveText(CARD_REFUND_GUIDE)
      })

      await test.step('APP-SEARCH-GROUPED-005: the groups and the status speak French', async () => {
        await page.goto('/fr/help')
        await searchFor(page, 'refund')
        const box = page.locator(SEARCH_BOX)
        await expect(box.getByRole('group', { name: 'Guides pratiques' })).toBeVisible()
        await expect(box.getByRole('group', { name: 'Questions fréquentes' })).toBeVisible()
        await searchFor(page, 'chargeback')
        await expect(box.getByRole('status')).toHaveText('Aucun résultat pour « chargeback »')
      })

      await test.step('API-SEARCH-RECORDS-001: each group has a window of five and its true total', async () => {
        const answer = await askGrouped(page.request, 'refund', ['questions', 'guides'])
        expect(answer.status).toBe(200)
        const body = JSON.parse(answer.text) as GroupedAnswer
        expect(body.groups.map((group) => group.table)).toEqual(['questions', 'guides'])
        expect(body.groups[1]!.total).toBe(12)
        expect(body.groups[1]!.records).toHaveLength(5)
        expect(body.groups[0]!.records[0]!.href).toBeUndefined()
      })

      await test.step('API-SEARCH-RECORDS-002: bounds are refused and unknown tables answer as hidden', async () => {
        expect((await askGrouped(page.request, 'r'.repeat(201), ['guides'])).status).toBe(400)
        const eleven = Array.from({ length: 11 }, () => 'guides')
        expect((await askGrouped(page.request, 'refund', eleven)).status).toBe(400)
        const short = await askGrouped(page.request, 'r', ['guides'])
        expect((JSON.parse(short.text) as GroupedAnswer).groups).toEqual([])
        const unknown = await askGrouped(page.request, 'refund', ['refund_policies'])
        const hidden = await askGrouped(page.request, 'refund', ['internal_notes'])
        expect(JSON.parse(unknown.text)).toEqual({ query: 'refund', groups: [] })
        expect(JSON.parse(hidden.text)).toEqual({ query: 'refund', groups: [] })
      })

      await test.step('APP-SEARCH-GROUPED-009: a refused search keeps its last groups, never the empty state', async () => {
        await expectRefusedSearchesKeepTheirAnswer(page)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-SEARCH-GROUPED-002: a member never sees the notes, an admin does', async () => {
        await createAuthenticatedMember({ email: 'support-agent@example.com' })
        const response = await page.goto('/help')
        const html = (await response?.text()) ?? ''
        await searchFor(page, 'refund')
        await expect(resultGroups(page)).toHaveCount(2)
        for (const name of ['internal_notes', 'Internal notes']) expect(html).not.toContain(name)
        await signOut()
        await createAuthenticatedAdmin({ email: 'support-lead@example.com' })
        await page.goto('/help')
        await searchFor(page, 'refund')
        await expect(resultGroups(page)).toHaveCount(3)
        await expect(resultGroups(page).nth(2)).toHaveAccessibleName('Internal notes')
      })

      await test.step('APP-SEARCH-GROUPED-006: a box without tables or naming an unknown table is refused', async () => {
        await expect(startServerWithSchema(withBox({}))).rejects.toThrow(
          /scope: records[\s\S]*tables/
        )
        await expect(
          startServerWithSchema(withBox({ tables: ['guides', 'faqs'] }))
        ).rejects.toThrow(/faqs/)
      })

      await test.step('APP-SEARCH-GROUPED-008: a table opened by a typed password gets its group', async () => {
        await startServerWithSchema(CLUB_SEARCH, {
          env: { MEMBERS_PASSWORD: CLUB_PASSWORD },
          freshDatabase: true,
        })
        await executeQuery(
          "INSERT INTO members (name, crew) VALUES ('Ines Garnier', 'Coxed four'), ('Tomas Lindqvist', 'Single scull')"
        )
        await page.goto('/search')
        const answered = waitForAnswer(page, (path) => path === GROUPED_READ)
        await page.locator('#club-search').getByPlaceholder('Search the club').fill('Garnier')
        await answered
        await expect(page.locator('#club-search').getByRole('status')).toHaveText(
          'No results for “Garnier”'
        )
        await page.goto('/members')
        await page.getByLabel('Password').fill(CLUB_PASSWORD)
        await page.getByRole('button', { name: 'Unlock' }).click()
        await expect(page).toHaveURL(/\/members$/)
        await page.goto('/search')
        const again = waitForAnswer(page, (path) => path === GROUPED_READ)
        await page.locator('#club-search').getByPlaceholder('Search the club').fill('Garnier')
        await again
        const members = page.locator('#club-search').getByRole('group', { name: 'Members' })
        await expect(members.getByText('Ines Garnier')).toBeVisible()
      })
    }
  )
})
