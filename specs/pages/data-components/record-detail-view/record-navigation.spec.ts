/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

// ════════════════════════════════════════════════════════════════════════════
// APP-PAGES-RECORD-DETAIL-049..052 — a neighbour reference inside a translation
//
// A bilingual job board writes its pager sentence as a `$t:` key, because word
// order changes between languages: « Previous: CRM » is « Précédent : CRM ».
// The `$collection.previous.title` reference therefore lives INSIDE the
// translation value, and the page has to fill it there — after the key is
// translated, from the page's neighbours, exactly as it fills `$record.*` — or
// the reader meets `$collection.previous.title` in prose.
// ════════════════════════════════════════════════════════════════════════════

const jobBoardSchema = {
  name: 'job-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: {
        'pager.href': '/jobs',
        'pager.prev': 'Previous: $collection.previous.title',
        'pager.prevBand': 'Previous: $collection.previous.title [$collection.previous.salary_band]',
      },
      fr: {
        'pager.href': '/jobs',
        'pager.prev': 'Précédent : $collection.previous.title',
        'pager.prevBand':
          'Précédent : $collection.previous.title [$collection.previous.salary_band]',
      },
    },
  },
  tables: [
    {
      id: 1,
      name: 'jobs',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const, required: true, unique: true },
        { id: 2, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 3, name: 'salary_band', type: 'single-line-text' as const },
      ],
      // Every visitor reads a job; only admins read its salary band
      permissions: {
        read: 'all' as const,
        fields: [{ field: 'salary_band', read: ['admin'] as const }],
      },
    },
  ],
  pages: [
    {
      name: 'job',
      path: '/jobs/:slug',
      collection: { table: 'jobs', slugField: 'slug' },
      meta: { title: '$record.title', description: 'An open role on the job board' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          // The pager sentence comes from the dictionary
          type: 'link' as const,
          props: {
            href: '$t:pager.href/$collection.previous.slug',
            'data-testid': 'translated-prev-link',
          },
          children: [{ type: 'text' as const, element: 'span' as const, content: '$t:pager.prev' }],
        },
        {
          // Control: the same reference written straight into the content
          type: 'link' as const,
          props: {
            href: '$t:pager.href/$collection.previous.slug',
            'data-testid': 'literal-prev-link',
          },
          children: [
            {
              type: 'text' as const,
              element: 'span' as const,
              content: 'LITERAL: $collection.previous.title',
            },
          ],
        },
        {
          // A caption whose only neighbour reference lives in the dictionary
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'prev-caption' },
          content: '$t:pager.prev',
        },
        {
          // A translated sentence naming a field the visitor may not read
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'translated-prev-band' },
          content: '$t:pager.prevBand',
        },
        {
          // Control: the same sentence written straight into the content
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'literal-prev-band' },
          content: 'Previous: $collection.previous.title [$collection.previous.salary_band]',
        },
      ],
    },
  ],
}

/** Two open roles, in board order: CRM first, then Helpdesk. */
const JOB_ROWS = [
  "INSERT INTO jobs (id, slug, title, salary_band) VALUES (1, 'crm', 'CRM', 'Band C — 52k'), (2, 'helpdesk', 'Helpdesk', 'Band B — 41k')",
]

/**
 * A course whose lesson page says, in the reader's language, which lesson
 * comes next and where she left off. `collection.resume` reads her own rows of
 * `completions`; the collection's order is the lessons' id order.
 */
const translatedLessonPagerSchema = {
  name: 'course-pager',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: {
        'lesson.next': 'Up next: $collection.next.title',
        'lesson.resume': 'Pick up where you left off: $collection.resume.title',
      },
      fr: {
        'lesson.next': 'Ensuite : $collection.next.title',
        'lesson.resume': 'Reprendre là où vous en étiez : $collection.resume.title',
      },
    },
  },
  tables: [
    {
      id: 1,
      name: 'lessons',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
      ],
      unique: [{ fields: ['slug'] }],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'completions',
      fields: [
        {
          id: 1,
          name: 'lesson',
          type: 'relationship' as const,
          relatedTable: 'lessons',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 2, name: 'member', type: 'user' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'lesson',
      path: '/lessons/:slug',
      access: 'authenticated' as const,
      collection: {
        table: 'lessons',
        slugField: 'slug',
        resume: { table: 'completions', link: 'lesson', user: 'member' },
      },
      meta: { title: '$record.title', description: 'A lesson of the course' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'link' as const,
          props: { href: '/lessons/$collection.next.slug', 'data-testid': 'next-link' },
          children: [
            { type: 'text' as const, element: 'span' as const, content: '$t:lesson.next' },
          ],
        },
        {
          type: 'link' as const,
          props: { href: '/lessons/$collection.resume.slug', 'data-testid': 'resume-link' },
          children: [
            { type: 'text' as const, element: 'span' as const, content: '$t:lesson.resume' },
          ],
        },
      ],
    },
  ],
}

/** Four lessons of one course, in order. */
const LESSON_ROWS = [
  `INSERT INTO lessons (id, title, slug) VALUES
     (1, 'Collect the questions', 'collect-the-questions'),
     (2, 'Draw the model', 'draw-the-model'),
     (3, 'Pick field types', 'pick-field-types'),
     (4, 'Name your tables', 'name-your-tables')`,
]

/**
 * E2E Tests for Record Navigation (Previous/Next)
 *
 * Source: docs/user-stories/as-developer/pages/data-components/record-detail-view.md
 * User Story: US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-005
 */

test.describe('US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-005: Record Navigation (Previous/Next)', () => {
  test(
    'APP-PAGES-RECORD-DETAIL-017: previous and next links render using $collection variables',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A collection page with previous/next navigation using $collection.previous and $collection.next
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              {
                name: 'status',
                type: 'single-select',
                options: ['active', 'inactive'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contact-detail',
            path: '/contacts/:id',
            collection: {
              table: 'contacts',
              slugField: 'id',
              filter: [{ field: 'status', operator: 'eq', value: 'active' }],
            },
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
            components: [
              {
                type: 'text',
                element: 'h2',
                props: { id: 'contact-name' },
                content: '$record.name',
              },
              {
                type: 'form',
                dataSource: { table: 'contacts', mode: 'single', param: 'id' },
              },
              {
                type: 'container',
                element: 'nav',
                props: {
                  id: 'record-nav',
                  className: 'flex justify-between border-t pt-6 mt-8',
                },
                children: [
                  {
                    type: 'link',
                    props: {
                      href: '/contacts/$collection.previous.id',
                      id: 'prev-link',
                    },
                    content: '$collection.previous.name',
                  },
                  {
                    type: 'link',
                    props: {
                      href: '/contacts/$collection.next.id',
                      id: 'next-link',
                    },
                    content: '$collection.next.name',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, status) VALUES ('Alice Johnson', 'active')",
        "INSERT INTO contacts (name, status) VALUES ('Bob Smith', 'active')",
        "INSERT INTO contacts (name, status) VALUES ('Carol Davis', 'active')",
      ])

      // WHEN: The record detail renders for the middle record (Bob, id=2)
      await page.goto('/contacts/2')

      // THEN: Previous and next links appear with $collection variable values
      await expect(page.locator('#prev-link')).toContainText('Alice Johnson')
      await expect(page.locator('#next-link')).toContainText('Carol Davis')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-018: previous link is disabled or hidden at beginning of collection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A record at the beginning of the collection
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              {
                name: 'status',
                type: 'single-select',
                options: ['active', 'inactive'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contact-detail',
            path: '/contacts/:id',
            collection: {
              table: 'contacts',
              slugField: 'id',
              filter: [{ field: 'status', operator: 'eq', value: 'active' }],
            },
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
            components: [
              {
                type: 'text',
                element: 'h2',
                props: { id: 'contact-name' },
                content: '$record.name',
              },
              {
                type: 'container',
                element: 'nav',
                props: { id: 'record-nav' },
                children: [
                  {
                    type: 'link',
                    props: {
                      href: '/contacts/$collection.previous.id',
                      id: 'prev-link',
                    },
                    content: '$collection.previous.name',
                  },
                  {
                    type: 'link',
                    props: {
                      href: '/contacts/$collection.next.id',
                      id: 'next-link',
                    },
                    content: '$collection.next.name',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, status) VALUES ('Alice Johnson', 'active')",
        "INSERT INTO contacts (name, status) VALUES ('Bob Smith', 'active')",
        "INSERT INTO contacts (name, status) VALUES ('Carol Davis', 'active')",
      ])

      // WHEN: The first record in the collection renders
      await page.goto('/contacts/1')

      // THEN: The previous link is disabled or hidden because $collection.previous is null
      const prevLink = page.locator('#prev-link')
      const isHidden = await prevLink.isHidden()
      const isDisabled = isHidden
        ? true
        : await prevLink.evaluate((el) => {
            return el.hasAttribute('aria-disabled') || el.getAttribute('aria-disabled') === 'true'
          })
      expect(isHidden || isDisabled).toBe(true)

      // Next link should still be functional
      await expect(page.locator('#next-link')).toContainText('Bob Smith')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-019: next link is disabled or hidden at end of collection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A record at the end of the collection
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              {
                name: 'status',
                type: 'single-select',
                options: ['active', 'inactive'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contact-detail',
            path: '/contacts/:id',
            collection: {
              table: 'contacts',
              slugField: 'id',
              filter: [{ field: 'status', operator: 'eq', value: 'active' }],
            },
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
            components: [
              {
                type: 'text',
                element: 'h2',
                props: { id: 'contact-name' },
                content: '$record.name',
              },
              {
                type: 'container',
                element: 'nav',
                props: { id: 'record-nav' },
                children: [
                  {
                    type: 'link',
                    props: {
                      href: '/contacts/$collection.previous.id',
                      id: 'prev-link',
                    },
                    content: '$collection.previous.name',
                  },
                  {
                    type: 'link',
                    props: {
                      href: '/contacts/$collection.next.id',
                      id: 'next-link',
                    },
                    content: '$collection.next.name',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, status) VALUES ('Alice Johnson', 'active')",
        "INSERT INTO contacts (name, status) VALUES ('Bob Smith', 'active')",
        "INSERT INTO contacts (name, status) VALUES ('Carol Davis', 'active')",
      ])

      // WHEN: The last record in the collection renders
      await page.goto('/contacts/3')

      // THEN: The next link is disabled or hidden because $collection.next is null
      const nextLink = page.locator('#next-link')
      const isHidden = await nextLink.isHidden()
      const isDisabled = isHidden
        ? true
        : await nextLink.evaluate((el) => {
            return el.hasAttribute('aria-disabled') || el.getAttribute('aria-disabled') === 'true'
          })
      expect(isHidden || isDisabled).toBe(true)

      // Previous link should still be functional
      await expect(page.locator('#prev-link')).toContainText('Bob Smith')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-020: clicking next navigates to next record without returning to list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Previous/next navigation links on a record detail page
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'contacts',
            fields: [
              { name: 'name', type: 'single-line-text' },
              {
                name: 'status',
                type: 'single-select',
                options: ['active', 'inactive'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contact-detail',
            path: '/contacts/:id',
            collection: {
              table: 'contacts',
              slugField: 'id',
              filter: [{ field: 'status', operator: 'eq', value: 'active' }],
            },
            meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
            components: [
              {
                type: 'text',
                element: 'h2',
                props: { id: 'contact-name' },
                content: '$record.name',
              },
              {
                type: 'container',
                element: 'nav',
                props: { id: 'record-nav' },
                children: [
                  {
                    type: 'link',
                    props: {
                      href: '/contacts/$collection.previous.id',
                      id: 'prev-link',
                    },
                    content: '$collection.previous.name',
                  },
                  {
                    type: 'link',
                    props: {
                      href: '/contacts/$collection.next.id',
                      id: 'next-link',
                    },
                    content: '$collection.next.name',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, status) VALUES ('Alice Johnson', 'active')",
        "INSERT INTO contacts (name, status) VALUES ('Bob Smith', 'active')",
        "INSERT INTO contacts (name, status) VALUES ('Carol Davis', 'active')",
      ])

      // WHEN: The user clicks the next link from Alice's record
      await page.goto('/contacts/1')
      await expect(page.locator('#contact-name')).toContainText('Alice Johnson')
      await page.locator('#next-link').click()

      // THEN: The page navigates directly to Bob's record without returning to the list
      await expect(page).toHaveURL('/contacts/2')
      await expect(page.locator('#contact-name')).toContainText('Bob Smith')

      // Navigate one more time to Carol
      await page.locator('#next-link').click()
      await expect(page).toHaveURL('/contacts/3')
      await expect(page.locator('#contact-name')).toContainText('Carol Davis')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-049: a $t: key whose translation carries $collection.previous.* is filled from the previous record in every language, as the same reference written in the content is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bilingual job board, CRM then Helpdesk
      await startServerWithSchema(jobBoardSchema)
      await executeQuery(JOB_ROWS)

      // WHEN: an English reader opens Helpdesk, whose previous role is CRM
      await page.goto('/jobs/helpdesk')
      await expect(page.getByRole('heading', { level: 1, name: 'Helpdesk' })).toBeVisible()

      // THEN (control): the reference written in the content reads CRM, and
      // both links lead to CRM's page
      await expect(page.getByTestId('literal-prev-link')).toHaveText('LITERAL: CRM')
      await expect(page.getByTestId('literal-prev-link')).toHaveAttribute('href', '/jobs/crm')
      await expect(page.getByTestId('translated-prev-link')).toHaveAttribute('href', '/jobs/crm')

      // THEN: the translated pager sentence names the previous role too
      await expect(page.getByTestId('translated-prev-link')).toHaveText('Previous: CRM')
      await expect(page.getByTestId('prev-caption')).toHaveText('Previous: CRM')

      // AND: no reference reaches the served bytes
      const served = await (await page.request.get('/jobs/helpdesk')).text()
      expect(served).not.toContain('$collection.')

      // WHEN: the reader opens the French page of the same role
      await page.goto('/fr/jobs/helpdesk')

      // THEN: the French sentence is filled from the same neighbour
      await expect(page.getByTestId('translated-prev-link')).toHaveText('Précédent : CRM')
      await expect(page.getByTestId('prev-caption')).toHaveText('Précédent : CRM')
      const servedFr = await (await page.request.get('/fr/jobs/helpdesk')).text()
      expect(servedFr).not.toContain('$collection.')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-050: a component whose translated text names a previous record that does not exist is left out of the page, as one naming it in its content is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bilingual job board, CRM then Helpdesk
      await startServerWithSchema(jobBoardSchema)
      await executeQuery(JOB_ROWS)

      // WHEN: a reader opens CRM, the first role, which has no previous one
      await page.goto('/jobs/crm')

      // THEN (control): the page itself renders
      await expect(page.getByRole('heading', { level: 1, name: 'CRM' })).toBeVisible()

      // THEN: neither previous link is in the DOM
      await expect(page.getByTestId('literal-prev-link')).toHaveCount(0)
      await expect(page.getByTestId('translated-prev-link')).toHaveCount(0)

      // AND: the caption whose only reference to the previous role lives in
      // the dictionary is left out too, rather than printed half-filled
      await expect(page.getByTestId('prev-caption')).toHaveCount(0)

      // AND: no reference, and no empty pager sentence, reaches the served bytes
      const served = await (await page.request.get('/jobs/crm')).text()
      expect(served).not.toContain('$collection.')
      expect(served).not.toContain('Previous:')

      // AND: the same holds in French
      await page.goto('/fr/jobs/crm')
      await expect(page.getByRole('heading', { level: 1, name: 'CRM' })).toBeVisible()
      await expect(page.getByTestId('prev-caption')).toHaveCount(0)
      const servedFr = await (await page.request.get('/fr/jobs/crm')).text()
      expect(servedFr).not.toContain('$collection.')
      expect(servedFr).not.toContain('Précédent')
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-051: $collection.next.* and $collection.resume.* inside a translated value are filled from the next record and from the reader’s resume record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a four-lesson course, and Ada, who completed the first two lessons
      await startServerWithSchema(translatedLessonPagerSchema)
      await executeQuery(LESSON_ROWS)
      const ada = await createAuthenticatedMember({
        email: 'ada@learn.example',
        password: 'AdaLearns123!',
        name: 'Ada Lovelace',
      })
      for (const lesson of [1, 2]) {
        const response = await page.request.post('/api/tables/completions/records', {
          data: { fields: { lesson, member: ada.user.id } },
        })
        expect(response.status(), await response.text()).toBe(201)
      }

      // WHEN: Ada opens the first lesson
      await page.goto('/lessons/collect-the-questions')
      await expect(
        page.getByRole('heading', { level: 1, name: 'Collect the questions' })
      ).toBeVisible()

      // THEN (control): both links lead where their own hrefs say — the next
      // lesson, and the first lesson she has not completed
      await expect(page.getByTestId('next-link')).toHaveAttribute('href', '/lessons/draw-the-model')
      await expect(page.getByTestId('resume-link')).toHaveAttribute(
        'href',
        '/lessons/pick-field-types'
      )

      // THEN: the translated sentences name those same lessons
      await expect(page.getByTestId('next-link')).toHaveText('Up next: Draw the model')
      await expect(page.getByTestId('resume-link')).toHaveText(
        'Pick up where you left off: Pick field types'
      )

      // AND: no reference reaches the served bytes
      const served = await (await page.request.get('/lessons/collect-the-questions')).text()
      expect(served).not.toContain('$collection.')

      // WHEN: she reads the same lesson in French
      await page.goto('/fr/lessons/collect-the-questions')

      // THEN: the French sentences are filled from the same records
      await expect(page.getByTestId('next-link')).toHaveText('Ensuite : Draw the model')
      await expect(page.getByTestId('resume-link')).toHaveText(
        'Reprendre là où vous en étiez : Pick field types'
      )
    }
  )

  test(
    'APP-PAGES-RECORD-DETAIL-052: a neighbour field the visitor may not read resolves to nothing inside a translated value, as it does in the content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a job board whose salary bands only admins read
      await startServerWithSchema(jobBoardSchema)
      await executeQuery(JOB_ROWS)

      // WHEN: an anonymous visitor opens Helpdesk, whose previous role is CRM
      await page.goto('/jobs/helpdesk')

      // THEN (control): written in the content, the band she may not read
      // resolves to nothing while the title she may read is filled
      await expect(page.getByTestId('literal-prev-band')).toHaveText('Previous: CRM []')

      // THEN: the translated sentence resolves the same way
      await expect(page.getByTestId('translated-prev-band')).toHaveText('Previous: CRM []')

      // AND: the band's value never reaches the page, nor does any reference
      const served = await (await page.request.get('/jobs/helpdesk')).text()
      expect(served).not.toContain('Band C')
      expect(served).not.toContain('$collection.')

      // AND: the same holds in French
      await page.goto('/fr/jobs/helpdesk')
      await expect(page.getByTestId('translated-prev-band')).toHaveText('Précédent : CRM []')
      const servedFr = await (await page.request.get('/fr/jobs/helpdesk')).text()
      expect(servedFr).not.toContain('Band C')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying record navigation workflow
  // Generated from 8 @spec tests
  // ============================================================================

  test(
    'APP-PAGES-RECORD-DETAIL-NAV-REGRESSION: user can complete full record navigation workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await test.step('Setup: Start server with collection page and navigation', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'contacts',
              fields: [
                { name: 'name', type: 'single-line-text' },
                {
                  name: 'status',
                  type: 'single-select',
                  options: ['active', 'inactive'],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'contact-detail',
              path: '/contacts/:id',
              collection: {
                table: 'contacts',
                slugField: 'id',
                filter: [{ field: 'status', operator: 'eq', value: 'active' }],
              },
              meta: { lang: 'en-US', title: 'Contact', description: 'Contact detail' },
              components: [
                {
                  type: 'text',
                  element: 'h2',
                  props: { id: 'contact-name' },
                  content: '$record.name',
                },
                {
                  type: 'container',
                  element: 'nav',
                  props: { id: 'record-nav' },
                  children: [
                    {
                      type: 'link',
                      props: {
                        href: '/contacts/$collection.previous.id',
                        id: 'prev-link',
                      },
                      content: '$collection.previous.name',
                    },
                    {
                      type: 'link',
                      props: {
                        href: '/contacts/$collection.next.id',
                        id: 'next-link',
                      },
                      content: '$collection.next.name',
                    },
                  ],
                },
              ],
            },
          ],
        })

        await executeQuery([
          "INSERT INTO contacts (name, status) VALUES ('Alice Johnson', 'active')",
          "INSERT INTO contacts (name, status) VALUES ('Bob Smith', 'active')",
          "INSERT INTO contacts (name, status) VALUES ('Carol Davis', 'active')",
        ])
      })

      await test.step('APP-PAGES-RECORD-DETAIL-017: Previous and next links render with $collection variables', async () => {
        await page.goto('/contacts/2')
        await expect(page.locator('#prev-link')).toContainText('Alice Johnson')
        await expect(page.locator('#next-link')).toContainText('Carol Davis')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-018: Previous link disabled at beginning', async () => {
        await page.goto('/contacts/1')
        const prevLink = page.locator('#prev-link')
        const isHidden = prevLink
        await expect(isHidden).toBeHidden()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-019: Next link disabled at end', async () => {
        await page.goto('/contacts/3')
        const nextLink = page.locator('#next-link')
        const isHidden = nextLink
        await expect(isHidden).toBeHidden()
      })

      await test.step('APP-PAGES-RECORD-DETAIL-020: Navigate through records sequentially', async () => {
        await page.goto('/contacts/1')
        await expect(page.locator('#contact-name')).toContainText('Alice Johnson')
        await page.locator('#next-link').click()
        await expect(page).toHaveURL('/contacts/2')
        await expect(page.locator('#contact-name')).toContainText('Bob Smith')
        await page.locator('#next-link').click()
        await expect(page).toHaveURL('/contacts/3')
        await expect(page.locator('#contact-name')).toContainText('Carol Davis')
      })

      await test.step('Reboot: bilingual job board with translated pager sentences', async () => {
        await startServerWithSchema(jobBoardSchema, { freshDatabase: true })
        await executeQuery(JOB_ROWS)
      })

      await test.step('APP-PAGES-RECORD-DETAIL-049: a translated value carrying $collection.previous.* is filled in every language', async () => {
        await page.goto('/jobs/helpdesk')
        await expect(page.getByTestId('translated-prev-link')).toHaveText('Previous: CRM')
        await expect(page.getByTestId('translated-prev-link')).toHaveAttribute('href', '/jobs/crm')
        await expect(page.getByTestId('prev-caption')).toHaveText('Previous: CRM')
        await page.goto('/fr/jobs/helpdesk')
        await expect(page.getByTestId('translated-prev-link')).toHaveText('Précédent : CRM')
        const servedFr = await (await page.request.get('/fr/jobs/helpdesk')).text()
        expect(servedFr).not.toContain('$collection.')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-050: a translated caption naming a missing previous record is left out', async () => {
        await page.goto('/jobs/crm')
        await expect(page.getByRole('heading', { level: 1, name: 'CRM' })).toBeVisible()
        await expect(page.getByTestId('translated-prev-link')).toHaveCount(0)
        await expect(page.getByTestId('prev-caption')).toHaveCount(0)
        const served = await (await page.request.get('/jobs/crm')).text()
        expect(served).not.toContain('Previous:')
      })

      await test.step('APP-PAGES-RECORD-DETAIL-052: an unreadable neighbour field resolves to nothing inside a translated value', async () => {
        await page.goto('/jobs/helpdesk')
        await expect(page.getByTestId('translated-prev-band')).toHaveText('Previous: CRM []')
        const served = await (await page.request.get('/jobs/helpdesk')).text()
        expect(served).not.toContain('Band C')
      })

      await test.step('Reboot: translated lesson pager with resume', async () => {
        await startServerWithSchema(translatedLessonPagerSchema, { freshDatabase: true })
        await executeQuery(LESSON_ROWS)
      })

      await test.step('APP-PAGES-RECORD-DETAIL-051: translated $collection.next.* and $collection.resume.* are filled', async () => {
        const ada = await createAuthenticatedMember({
          email: 'ada@learn.example',
          password: 'AdaLearns123!',
          name: 'Ada Lovelace',
        })
        for (const lesson of [1, 2]) {
          const response = await page.request.post('/api/tables/completions/records', {
            data: { fields: { lesson, member: ada.user.id } },
          })
          expect(response.status(), await response.text()).toBe(201)
        }
        await page.goto('/lessons/collect-the-questions')
        await expect(page.getByTestId('next-link')).toHaveText('Up next: Draw the model')
        await expect(page.getByTestId('resume-link')).toHaveText(
          'Pick up where you left off: Pick field types'
        )
        await page.goto('/fr/lessons/collect-the-questions')
        await expect(page.getByTestId('next-link')).toHaveText('Ensuite : Draw the model')
      })
    }
  )
})
