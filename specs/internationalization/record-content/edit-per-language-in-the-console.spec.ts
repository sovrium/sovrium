/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { openRecordItem } from '@/specs/admin/_items'
import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E specs for editing translatable record content one language at a time
 * in the console's record drawer, for a public form answered in the
 * visitor's language, and for the forms and bulk actions of the app's own
 * pages, which write in the language of the page they were served on.
 *
 * Source story: docs/user-stories/as-developer/internationalization/record-content.md
 *   → US-I18N-RECORD-CONTENT-004 (the records API is US-I18N-RECORD-CONTENT-003,
 *     in `write-per-language-through-the-api.spec.ts`)
 * Schema: src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts
 *         (`TranslatableOptionSchema`)
 *
 * Named after its story, as the story-to-spec mapping expects. These criteria write, and
 * each reads back what was STORED through `executeQuery`, never through the API that
 * wrote it, so a write path that resolved or dropped a language cannot hide behind a
 * read path doing the same.
 */

test.use({ serverMode: 'inprocess' })

/** The administrator the console steps sign in as. */
const ADMIN = { email: 'editor@atelier-lin.example', password: 'Atelier-Lin-2026!', name: 'Inès' }

/**
 * Atelier Lin's catalogue, written by signed-in members.
 *
 * - `products`: a SKU, a required translatable `name`;
 * - `reviews`: a reader's comment, translatable and optional, so a French
 *   visitor's answer can be the only language it holds;
 * - `review`: the public form writing a review.
 */
const catalogueApp = {
  name: 'atelier-lin-editing',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'de', locale: 'de-DE', label: 'Deutsch' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'name',
          type: 'single-line-text' as const,
          required: true,
          translatable: true,
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
    {
      id: 2,
      name: 'reviews',
      fields: [
        { id: 1, name: 'author', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'comment', type: 'long-text' as const, translatable: true },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'review',
      title: 'Leave a review',
      access: { require: 'all' as const },
      submitTo: { table: 'reviews' },
      fields: [
        { kind: 'table-field' as const, column: 'author', label: 'Name', required: true },
        { kind: 'table-field' as const, column: 'comment', label: 'Comment' },
      ],
    },
  ],
}

type Query = ServerFixtures['executeQuery']

/**
 * The stored `name` of the product `sku`, parsed when it is a map. A column
 * that still holds plain text comes back as that text, so a criterion's
 * `toEqual({...})` shows exactly what was stored instead.
 */
async function storedName(executeQuery: Query, sku: string): Promise<unknown> {
  const result = await executeQuery(`SELECT name::text AS name FROM products WHERE sku = $1`, [sku])
  const raw = result.rows[0]?.name as string | undefined
  if (raw === undefined) return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

const recordDrawer = (page: Page) =>
  page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))

/** APP-I18N-RECORD-CONTENT-009: the console drawer edits each language in its own tab. */
async function expectConsoleDrawerTabs(page: Page, executeQuery: Query): Promise<void> {
  // GIVEN: a shirt named in English and French
  await executeQuery(
    `INSERT INTO products (sku, name) VALUES ('LIN-030', '{"en":"Linen shirt","fr":"Chemise en lin"}')`
  )

  // WHEN: the administrator opens it in the console
  await page.goto('/_admin/records/products')
  // A press on the record's row (or, below the `sm` breakpoint, its item)
  // opens the record sheet, where the record is edited
  await openRecordItem(page, 'LIN-030')
  const drawer = recordDrawer(page)
  await expect(drawer).toBeVisible()

  // THEN: the name has one tab per declared language, each holding its value
  await expect(drawer.getByRole('tab', { name: 'English' })).toBeVisible()
  await expect(drawer.getByRole('tab', { name: 'Français' })).toBeVisible()
  await expect(drawer.getByRole('tab', { name: 'Deutsch' })).toBeVisible()
  await expect(drawer.getByRole('textbox', { name: 'name' })).toHaveValue('Linen shirt')
  await drawer.getByRole('tab', { name: 'Français' }).click()
  await expect(drawer.getByRole('textbox', { name: 'name' })).toHaveValue('Chemise en lin')
  await drawer.getByRole('tab', { name: 'Deutsch' }).click()
  await expect(drawer.getByRole('textbox', { name: 'name' })).toHaveValue('')

  // WHEN: the French name is edited and saved
  await drawer.getByRole('tab', { name: 'Français' }).click()
  await drawer.getByRole('textbox', { name: 'name' }).fill('Chemise en lin lavé')
  await drawer.getByRole('button', { name: 'Save' }).click()

  // THEN: French is replaced, English kept, German still absent
  await expect
    .poll(() => storedName(executeQuery, 'LIN-030'))
    .toEqual({ en: 'Linen shirt', fr: 'Chemise en lin lavé' })
}

/** APP-I18N-RECORD-CONTENT-010: a form answered in French writes the French value. */
async function expectFormWritesVisitorLanguage(page: Page, executeQuery: Query): Promise<void> {
  // WHEN: a visitor answers the review form in French
  await page.goto('/forms/review?lang=fr')
  await page.getByLabel('Name').fill('Camille')
  await page.getByLabel('Comment').fill('Très belle matière, taille un peu grand.')
  await page.getByRole('button', { name: /^(Envoyer|Submit)$/ }).click()

  // THEN: the comment is stored as its French value, and only that
  await expect
    .poll(async () => {
      const result = await executeQuery(
        `SELECT comment::text AS comment FROM reviews WHERE author = 'Camille'`
      )
      const raw = result.rows[0]?.comment as string | undefined
      if (raw === undefined) return undefined
      try {
        return JSON.parse(raw)
      } catch {
        return raw
      }
    })
    .toEqual({ fr: 'Très belle matière, taille un peu grand.' })
}

/**
 * A bilingual makers' directory anyone may join, with no sign-in: each maker
 * has a handle per language, unique in each language.
 */
const directoryApp = {
  name: 'atelier-directory',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [
    {
      id: 3,
      name: 'makers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'handle',
          type: 'single-line-text' as const,
          translatable: true,
          unique: true,
        },
      ],
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    },
  ],
  forms: [
    {
      id: 2,
      name: 'join-the-directory',
      title: 'Join the directory',
      submitTo: { table: 'makers' },
      fields: [
        { kind: 'table-field' as const, column: 'name', label: 'Name', required: true },
        { kind: 'table-field' as const, column: 'handle', label: 'Handle', required: true },
      ],
    },
  ],
}

/** The stored handles of the makers named `name`, parsed from their maps. */
async function storedHandles(executeQuery: Query, name: string): Promise<readonly unknown[]> {
  const result = await executeQuery(
    `SELECT handle::text AS handle FROM makers WHERE name = $1 ORDER BY id`,
    [name]
  )
  return result.rows.map((row: Record<string, unknown>) =>
    typeof row.handle === 'string' ? JSON.parse(row.handle) : row.handle
  )
}

/** Answer the directory form in French. */
async function joinInFrench(page: Page, name: string, handle: string): Promise<void> {
  await page.goto('/forms/join-the-directory?lang=fr')
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Handle').fill(handle)
  await page.getByRole('button', { name: /^(Envoyer|Submit)$/ }).click()
}

/** APP-I18N-RECORD-CONTENT-026: a French answer taking a French value another maker holds is refused under its field. */
async function expectFormClashDrawnOnTheField(page: Page, executeQuery: Query): Promise<void> {
  // GIVEN: Atelier Lin, "atelier-lin" in French, and Céramique Rose, "atelier-rose" in English only
  await executeQuery(
    `INSERT INTO makers (name, handle) VALUES
       ('Atelier Lin', '{"en":"linen-studio","fr":"atelier-lin"}'),
       ('Céramique Rose', '{"en":"atelier-rose"}')`
  )

  // WHEN: a visitor joins in French with the French handle Atelier Lin holds
  await joinInFrench(page, 'Atelier Lin Paris', 'atelier-lin')

  // THEN: the error is drawn under the Handle field, and under no other
  const handleError = page.locator('[data-field-error="handle"]')
  await expect(handleError).toBeVisible()
  await expect(handleError).not.toBeEmpty()
  await expect(page.locator('[data-field-error="name"]')).toHaveCount(0)
  // AND: nothing was stored
  expect(await storedHandles(executeQuery, 'Atelier Lin Paris')).toEqual([])

  // WHEN: she joins in French with the handle Céramique Rose holds in English only
  await joinInFrench(page, 'Atelier Rose', 'atelier-rose')

  // THEN: it is stored as her French handle
  await expect
    .poll(() => storedHandles(executeQuery, 'Atelier Rose'))
    .toEqual([{ fr: 'atelier-rose' }])
}

/**
 * A bilingual back office, French by default: editors write each article's
 * title and badge on the app's own pages, under `/` in French and under
 * `/en/` in English.
 *
 * - `/articles/:id`: the edit form of one article;
 * - `/new-article`: the form creating one;
 * - `/articles`: the list, whose bulk action features the selected articles.
 *
 * Browser detection is off, so a page's language is its address alone: the
 * test browser asks for English, and the unprefixed pages still serve French.
 * `detectingBackOfficeApp` turns it back on.
 */
const backOfficeApp = {
  name: 'journal-back-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'fr',
    fallback: 'fr',
    detectBrowser: false,
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'en', locale: 'en-US', label: 'English' },
    ],
  },
  tables: [
    {
      id: 4,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, translatable: true },
        { id: 2, name: 'badge', type: 'single-line-text' as const, translatable: true },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  forms: [
    {
      id: 3,
      name: 'new-article',
      title: 'New article',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'articles' },
      fields: [{ kind: 'table-field' as const, column: 'title', label: 'Title', required: true }],
    },
  ],
  pages: [
    {
      name: 'article',
      path: '/articles/:id',
      access: 'authenticated' as const,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Edit the article' },
        {
          type: 'form' as const,
          dataSource: { table: 'articles', mode: 'single' as const, param: 'id' },
          action: { type: 'crud' as const, operation: 'update' as const, table: 'articles' },
          fields: [{ field: 'title' }],
        },
      ],
    },
    {
      name: 'new-article',
      path: '/new-article',
      access: 'authenticated' as const,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'New article' },
        { type: 'form' as const, formRef: 'new-article' },
      ],
    },
    {
      name: 'articles',
      path: '/articles',
      access: 'authenticated' as const,
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'articles' },
          columns: [{ field: 'title', label: 'Title' }],
          selection: { mode: 'multiple' as const, showCheckboxes: true },
          bulkActions: [
            {
              label: 'Feature',
              action: {
                type: 'crud' as const,
                operation: 'update' as const,
                table: 'articles',
                data: { badge: 'Featured' },
              },
            },
          ],
        },
      ],
    },
  ],
}

/** The editor the back-office criteria sign in as. */
const EDITOR = { email: 'claire@journal.example', password: 'Journal-Edition-2026!' }

/** A stored translatable column of article `id`, parsed when it is a map. */
async function storedArticle(
  executeQuery: Query,
  id: number,
  column: 'title' | 'badge'
): Promise<unknown> {
  const result = await executeQuery(`SELECT ${column}::text AS value FROM articles WHERE id = $1`, [
    id,
  ])
  const raw = result.rows[0]?.value as string | null | undefined
  if (raw === undefined || raw === null) return raw
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

/** The stored title of the newest article whose title holds `text`. */
async function storedTitleHolding(executeQuery: Query, text: string): Promise<unknown> {
  const result = await executeQuery(
    `SELECT id FROM articles WHERE title::text LIKE $1 ORDER BY id DESC LIMIT 1`,
    [`%${text}%`]
  )
  const id = result.rows[0]?.id as number | string | undefined
  return id === undefined ? undefined : storedArticle(executeQuery, Number(id), 'title')
}

/** Fill the title of the page's form and submit it. */
async function submitTitle(page: Page, title: string): Promise<void> {
  await page.locator('form input[name="title"]').fill(title)
  await page.locator('form button[type="submit"]').click()
}

/** Answer the new-article form placed on the page. */
async function answerNewArticle(page: Page, title: string): Promise<void> {
  await page.getByLabel('Title').fill(title)
  await page.locator('form button[type="submit"]').click()
}

/** APP-I18N-RECORD-CONTENT-033: a page form under /en/ saves English and keeps French. */
async function expectPageFormUpdateWritesPageLanguage(
  page: Page,
  executeQuery: Query
): Promise<void> {
  // GIVEN: the opening-hours article, titled in French and in English
  await executeQuery(
    `INSERT INTO articles (id, title) VALUES (110, '{"fr":"Nos horaires","en":"Opening hours"}')`
  )

  // WHEN: the editor opens it under /en/, where the form shows the English title
  await page.goto('/en/articles/110')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await expect(page.locator('form input[name="title"]')).toHaveValue('Opening hours')
  // AND: she saves a new English title
  await submitTitle(page, 'Our opening hours')

  // THEN: English is replaced, and the French title is kept
  await expect
    .poll(() => storedArticle(executeQuery, 110, 'title'))
    .toEqual({ fr: 'Nos horaires', en: 'Our opening hours' })

  // WHEN (control): she opens it on the French page and saves a new French title
  await page.goto('/articles/110')
  await expect(page.locator('form input[name="title"]')).toHaveValue('Nos horaires')
  await submitTitle(page, 'Nos horaires d’été')

  // THEN: French is replaced, and the English title is kept
  await expect
    .poll(() => storedArticle(executeQuery, 110, 'title'))
    .toEqual({ fr: 'Nos horaires d’été', en: 'Our opening hours' })
}

/** APP-I18N-RECORD-CONTENT-034: a create form under /en/ stores its text as English. */
async function expectPageFormCreateWritesPageLanguage(
  page: Page,
  executeQuery: Query
): Promise<void> {
  // WHEN: the editor creates an article on the English page
  await page.goto('/en/new-article')
  await answerNewArticle(page, 'Summer market')

  // THEN: its title is stored as its English value only
  await expect
    .poll(() => storedTitleHolding(executeQuery, 'Summer market'))
    .toEqual({ en: 'Summer market' })

  // WHEN (control): she creates one on the French page
  await page.goto('/new-article')
  await answerNewArticle(page, 'Marché d’été')

  // THEN: its title is stored as its French value only
  await expect
    .poll(() => storedTitleHolding(executeQuery, 'Marché d’été'))
    .toEqual({ fr: 'Marché d’été' })
}

/** APP-I18N-RECORD-CONTENT-035: a bulk update from a list under /en/ writes English and keeps French. */
async function expectBulkUpdateWritesPageLanguage(page: Page, executeQuery: Query): Promise<void> {
  // GIVEN: the market article, badged "À la une" in French only
  await executeQuery(
    `INSERT INTO articles (id, title, badge) VALUES (120, '{"fr":"Le marché","en":"The market"}', '{"fr":"À la une"}')`
  )

  // WHEN: the editor selects it on the English list and features it
  await page.goto('/en/articles')
  const row = page.locator('tbody tr[data-row-id]', { hasText: 'The market' })
  await row.locator('input[type="checkbox"]').check()
  await page.getByRole('button', { name: 'Feature' }).click()

  // THEN: the badge gains its English value, and the French one is kept
  await expect
    .poll(() => storedArticle(executeQuery, 120, 'badge'))
    .toEqual({ fr: 'À la une', en: 'Featured' })
}

/** The same back office with browser detection on: an unprefixed page serves the browser's language. */
const detectingBackOfficeApp = {
  ...backOfficeApp,
  languages: { ...backOfficeApp.languages, detectBrowser: true },
}

/** APP-I18N-RECORD-CONTENT-036: an unprefixed page served in English by detection saves English. */
async function expectDetectedPageWritesServedLanguage(
  page: Page,
  executeQuery: Query
): Promise<void> {
  // GIVEN: the opening-hours article, titled in French and in English
  await executeQuery(
    `INSERT INTO articles (id, title) VALUES (130, '{"fr":"Nos horaires","en":"Opening hours"}')`
  )

  // WHEN: the editor, whose browser asks for English, opens it on the unprefixed page
  await page.goto('/articles/130')
  // THEN: the page is served in English and the form shows the English title
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await expect(page.locator('form input[name="title"]')).toHaveValue('Opening hours')

  // WHEN: she saves a new title there
  await submitTitle(page, 'Our opening hours')

  // THEN: the English title she was shown is replaced, and the French one is kept
  await expect
    .poll(() => storedArticle(executeQuery, 130, 'title'))
    .toEqual({ fr: 'Nos horaires', en: 'Our opening hours' })
}

test.describe('US-I18N-RECORD-CONTENT-004: Edit per language in the console and in public forms', () => {
  test(
    'APP-I18N-RECORD-CONTENT-009: the console record drawer shows one tab per declared language, and saving an edit in the French tab keeps the English value',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, signIn, page, executeQuery }) => {
      // GIVEN: an administrator signed in to the console of the catalogue
      await startServerWithSchema(catalogueApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      // WHEN: she opens a shirt, reads each tab, and edits the French name
      // THEN: each tab holds its language, and the save keeps English
      await expectConsoleDrawerTabs(page, executeQuery)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-010: a public form answered in French stores the answer to a translatable field as its French value',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the public review form
      await startServerWithSchema(catalogueApp)
      // WHEN: a visitor answers it in French
      // THEN: the comment is stored as its French value only
      await expectFormWritesVisitorLanguage(page, executeQuery)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-026: a public form answered in French, giving a unique translatable field a value another record holds in French, shows the error under that field and stores nothing, while a value held only in English is accepted',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the public directory form, two makers already listed
      await startServerWithSchema(directoryApp)
      // WHEN: a visitor joins in French with a French handle taken, then with one taken in English only
      // THEN: the first shows its error under Handle and stores nothing, the second is stored in French
      await expectFormClashDrawnOnTheField(page, executeQuery)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-033: a page form under /en/ saves the edit of a translatable field as its English value and keeps the French one, while the same form on the default-language page saves French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, executeQuery }) => {
      // GIVEN: an editor signed in to the French-by-default back office
      await startServerWithSchema(backOfficeApp)
      await createAuthenticatedUser(EDITOR)
      // WHEN: she saves the title on /en/articles/110, then on /articles/110
      // THEN: the first replaces English only, the second French only
      await expectPageFormUpdateWritesPageLanguage(page, executeQuery)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-034: a page form under /en/ creating a record stores a translatable field as its English value, and on the default-language page as its French value',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, executeQuery }) => {
      // GIVEN: an editor signed in to the French-by-default back office
      await startServerWithSchema(backOfficeApp)
      await createAuthenticatedUser(EDITOR)
      // WHEN: she creates one article on /en/new-article, another on /new-article
      // THEN: the first title is stored in English only, the second in French only
      await expectPageFormCreateWritesPageLanguage(page, executeQuery)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-035: a bulk update run from a list page under /en/ writes a translatable field as its English value and keeps the French one',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, executeQuery }) => {
      // GIVEN: an editor signed in to the French-by-default back office
      await startServerWithSchema(backOfficeApp)
      await createAuthenticatedUser(EDITOR)
      // WHEN: she features the market article from /en/articles
      // THEN: its badge gains English and keeps French
      await expectBulkUpdateWritesPageLanguage(page, executeQuery)
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-036: with browser detection on, a page form on the unprefixed page served in English saves the edit as its English value and keeps the French one',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, executeQuery }) => {
      // GIVEN: an editor whose browser asks for English, in a back office that detects it
      await startServerWithSchema(detectingBackOfficeApp)
      await createAuthenticatedUser(EDITOR)
      // WHEN: she saves the title on /articles/130, served to her in English
      // THEN: English is replaced, French kept
      await expectDetectedPageWritesServedLanguage(page, executeQuery)
    }
  )
})

test.describe('US-I18N-RECORD-CONTENT-004: Edit per language in the console and in public forms — regression', () => {
  test(
    'APP-I18N-RECORD-CONTENT-EDIT-REGRESSION: an administrator edits a record per language in the console, then a visitor answers a form in French',
    { tag: ['@regression', '@domain:internationalization'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, page, executeQuery }) => {
      // GIVEN: one boot serves both steps: the console step signs the
      // bootstrap administrator in, the form step is anonymous
      await startServerWithSchema(catalogueApp, { adminBootstrap: ADMIN })

      await test.step('APP-I18N-RECORD-CONTENT-009: the console drawer edits per language', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await expectConsoleDrawerTabs(page, executeQuery)
      })

      await test.step('APP-I18N-RECORD-CONTENT-010: a French form answer writes French', async () => {
        await page.context().clearCookies()
        await expectFormWritesVisitorLanguage(page, executeQuery)
      })

      await test.step('APP-I18N-RECORD-CONTENT-026: a French answer taking a French value is refused under its field', async () => {
        // Reboot: the makers' directory, on a fresh database.
        await startServerWithSchema(directoryApp, { freshDatabase: true })
        await expectFormClashDrawnOnTheField(page, executeQuery)
      })

      // Reboot: the bilingual back office, on a fresh database, an editor signed in.
      await startServerWithSchema(backOfficeApp, { freshDatabase: true })
      await page.context().clearCookies()
      await createAuthenticatedUser(EDITOR)

      await test.step('APP-I18N-RECORD-CONTENT-033: a page edit form writes the language of its page', async () => {
        await expectPageFormUpdateWritesPageLanguage(page, executeQuery)
      })

      await test.step('APP-I18N-RECORD-CONTENT-034: a page form creating a record writes the page language', async () => {
        await expectPageFormCreateWritesPageLanguage(page, executeQuery)
      })

      await test.step('APP-I18N-RECORD-CONTENT-035: a bulk update from an /en/ list writes English', async () => {
        await expectBulkUpdateWritesPageLanguage(page, executeQuery)
      })

      // Reboot: the same back office detecting the browser's language, on a fresh database.
      await startServerWithSchema(detectingBackOfficeApp, { freshDatabase: true })
      await page.context().clearCookies()
      await createAuthenticatedUser(EDITOR)

      await test.step('APP-I18N-RECORD-CONTENT-036: an unprefixed page served in English saves English', async () => {
        await expectDetectedPageWritesServedLanguage(page, executeQuery)
      })
    }
  )
})
