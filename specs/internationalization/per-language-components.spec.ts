/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for per-language components
 *
 * User Story: US-I18N-PER-LANGUAGE-COMPONENTS
 * Source: src/domain/models/app/pages/components/i18n.ts (`content`, `props`, `hidden`)
 *
 * A component's `i18n.<lang>` entry carries `props`, applied whole, in that language
 * only, and `hidden`, which leaves a component out of one language's page.
 */

test.use({ serverMode: 'inprocess' })

/**
 * A linen-shirt shop's page in three languages: a headline whose German
 * override is smaller, a packshot with a French image and French alt text, and
 * a promotion that only runs in France. One config serves every criterion.
 */
const linenShopApp = () => ({
  name: 'atelier-lumen',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'de', locale: 'de-DE', label: 'Deutsch' },
    ],
  },
  pages: [
    {
      name: 'shop',
      path: '/shop',
      meta: { title: 'Atelier Lumen' },
      components: [
        {
          type: 'text' as const,
          element: 'h1' as const,
          content: 'Linen shirts, cut in Lyon',
          props: { className: 'tracking-[0.21em] text-5xl', 'data-testid': 'headline' },
          i18n: {
            de: {
              content: 'Leinenhemden, in Lyon zugeschnitten',
              props: { className: 'tracking-[0.37em] text-4xl' },
            },
          },
        },
        {
          type: 'image' as const,
          props: {
            src: '/images/shirt-en.jpg',
            alt: 'A white linen shirt on a hanger',
            width: 800,
            height: 1000,
            'data-testid': 'packshot',
          },
          i18n: {
            fr: {
              props: {
                src: '/images/shirt-fr.jpg',
                alt: 'Une chemise en lin blanc sur un cintre',
              },
            },
          },
        },
        {
          type: 'container' as const,
          props: { className: 'rounded-md p-4', 'data-testid': 'france-promotion' },
          i18n: { en: { hidden: true }, de: { hidden: true } },
          children: [
            {
              type: 'text' as const,
              element: 'p' as const,
              content: "Livraison offerte en France jusqu'au 30 novembre",
              props: { 'data-testid': 'france-promotion-line' },
            },
          ],
        },
      ],
    },
  ],
})

/**
 * APP-I18N-PER-LANGUAGE-COMPONENTS-001: the German override replaces the
 * headline's class list whole, the prop it does not name stays, and English
 * keeps the component's own classes.
 */
async function expectPerLanguagePropsReplaceTheirOwn(page: Page): Promise<void> {
  // WHEN: a reader opens the shop page in German
  await page.goto('/de/shop')

  // THEN: the headline carries the German class list alone, and keeps its test id
  const german = page.getByTestId('headline')
  await expect(german).toHaveText('Leinenhemden, in Lyon zugeschnitten')
  await expect(german).toHaveClass(/tracking-\[0\.37em\]/)
  await expect(german).toHaveClass(/text-4xl/)
  await expect(german).not.toHaveClass(/text-5xl/)
  await expect(german).not.toHaveClass(/tracking-\[0\.21em\]/)

  // WHEN: the same page is opened in English, which has no entry
  await page.goto('/en/shop')

  // THEN: the headline keeps the component's own classes
  const english = page.getByTestId('headline')
  await expect(english).toHaveText('Linen shirts, cut in Lyon')
  await expect(english).toHaveClass(/text-5xl/)
  await expect(english).not.toHaveClass(/text-4xl/)
}

/**
 * APP-I18N-PER-LANGUAGE-COMPONENTS-002: the image draws its French source and
 * alt text in French, and its own in German.
 */
async function expectImageDrawsItsPerLanguageSourceAndAlt(page: Page): Promise<void> {
  // WHEN: a reader opens the shop page in French
  await page.goto('/fr/shop')

  // THEN: the packshot is the French image, described in French
  const french = page.getByTestId('packshot')
  await expect(french).toHaveAttribute('src', /\/images\/shirt-fr\.jpg/)
  await expect(french).toHaveAttribute('alt', 'Une chemise en lin blanc sur un cintre')

  // WHEN: the page is opened in German, which names no image of its own
  await page.goto('/de/shop')

  // THEN: the packshot is the image's own, with its own alt text
  const german = page.getByTestId('packshot')
  await expect(german).toHaveAttribute('src', /\/images\/shirt-en\.jpg/)
  await expect(german).toHaveAttribute('alt', 'A white linen shirt on a hanger')
}

/**
 * APP-I18N-PER-LANGUAGE-COMPONENTS-003: a class written only in the German
 * override is compiled into the stylesheet, as the component's own is.
 */
async function expectPerLanguageClassInStylesheet(page: Page): Promise<void> {
  // WHEN: the stylesheet the app serves is read
  const response = await page.request.get('/assets/output.css')
  expect(response.ok()).toBe(true)
  const css = await response.text()

  // THEN: the class the component itself uses is there (control)
  expect(css).toContain('.tracking-\\[0\\.21em\\]')

  // AND: the class only the German override uses is there too
  expect(css).toContain('.tracking-\\[0\\.37em\\]')
}

/**
 * APP-I18N-PER-LANGUAGE-COMPONENTS-004: the promotion hidden in English and
 * German is left out of those pages with its line, and drawn in French.
 */
async function expectHiddenComponentLeftOut(page: Page): Promise<void> {
  // WHEN: a reader opens the shop page in French
  await page.goto('/fr/shop')

  // THEN: the promotion and its line are drawn
  await expect(page.getByTestId('france-promotion')).toBeVisible()
  await expect(page.getByTestId('france-promotion-line')).toHaveText(
    "Livraison offerte en France jusqu'au 30 novembre"
  )

  // WHEN: the page is opened in English
  const response = await page.goto('/en/shop')
  const html = (await response?.text()) ?? ''

  // THEN: the page is drawn (control) but neither the promotion nor its line is in it
  await expect(page.getByTestId('headline')).toBeVisible()
  await expect(page.getByTestId('france-promotion')).toHaveCount(0)
  await expect(page.getByTestId('france-promotion-line')).toHaveCount(0)
  expect(html).not.toContain('Livraison offerte')

  // AND: German leaves it out as well
  await page.goto('/de/shop')
  await expect(page.getByTestId('headline')).toBeVisible()
  await expect(page.getByTestId('france-promotion')).toHaveCount(0)
}

/**
 * The shop's catalogue: a search list over its products, published in English
 * and French (German is a draft). Each row draws the product's name, larger in
 * English, and a French delivery line that English hides; the German row copy
 * is the translator's unfinished draft.
 */
const catalogueSearchApp = () => ({
  name: 'atelier-lumen',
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
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'catalogue',
      path: '/catalogue',
      languages: ['en', 'fr'],
      meta: { title: 'Catalogue' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'product-search' },
          dataSource: { table: 'products', mode: 'search' as const, searchFields: ['name'] },
          children: [
            {
              type: 'text' as const,
              content: '$record.name',
              props: { className: 'text-sm', 'data-testid': 'row-name' },
              i18n: {
                en: { props: { className: 'text-lg font-semibold', 'data-testid': 'row-name' } },
                de: { content: 'Entwurf, nicht übersetzt: $record.name' },
              },
            },
            {
              type: 'container' as const,
              props: { 'data-testid': 'row-delivery' },
              i18n: { en: { hidden: true } },
              children: [{ type: 'text' as const, content: 'Livraison offerte en France' }],
            },
          ],
        },
      ],
    },
  ],
})

/**
 * APP-I18N-PER-LANGUAGE-COMPONENTS-005: the English catalogue's search rows
 * are drawn as the server draws English: the larger name, no French delivery
 * line, and nothing of the German draft anywhere in the page.
 */
async function expectSearchRowsDrawnInThePageLanguage(
  page: Page,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> {
  // GIVEN: two products
  await executeQuery(
    "INSERT INTO products (name) VALUES ('Linen shirt, natural white'), ('Linen apron, indigo')"
  )

  // WHEN: a reader opens the English catalogue
  const response = await page.goto('/en/catalogue')
  const html = (await response?.text()) ?? ''

  // THEN: the rows are drawn (control)
  const names = page.getByTestId('row-name')
  await expect(names).toHaveCount(2)
  await expect(names.first()).toBeVisible()

  // AND: each name wears the English props, not the component's own
  await expect(names.first()).toHaveClass(/text-lg/)
  await expect(names.first()).not.toHaveClass(/text-sm/)

  // AND: the delivery line English hides is drawn in no row and sent nowhere
  await expect(page.getByTestId('row-delivery')).toHaveCount(0)
  expect(html).not.toContain('Livraison offerte en France')

  // AND: the German draft copy is not in the page
  expect(html).not.toContain('Entwurf, nicht übersetzt')
}

test.describe('US-I18N-PER-LANGUAGE-COMPONENTS: per-language components', () => {
  test(
    "APP-I18N-PER-LANGUAGE-COMPONENTS-001: a component's per-language props replace its own props of the same name in that language, whole, and the props they do not name, and every other language, keep the component's values",
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a shop page whose headline has a smaller German class list
      await startServerWithSchema(linenShopApp())

      // WHEN: a reader opens the page in German, then in English
      // THEN: German draws the override, English the component's own
      await expectPerLanguagePropsReplaceTheirOwn(page)
    }
  )

  test(
    'APP-I18N-PER-LANGUAGE-COMPONENTS-002: an image draws its per-language source and alt text in that language, and its own elsewhere',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a shop page whose packshot has a French image and French alt text
      await startServerWithSchema(linenShopApp())

      // WHEN: a reader opens the page in French, then in German
      // THEN: French draws the French image, German the image's own
      await expectImageDrawsItsPerLanguageSourceAndAlt(page)
    }
  )

  // The class collector reads every string of the config, the `i18n` entries
  // included, so a class used in one language alone is compiled.
  test(
    "APP-I18N-PER-LANGUAGE-COMPONENTS-003: a class used only in one language's props is in the app's stylesheet",
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the shop, started with its own stylesheet rather than the suite's shared one
      await startServerWithSchema(linenShopApp(), {
        mode: 'spawn',
        env: { SOVRIUM_CSS_FILE: '' },
      })

      // WHEN: the stylesheet is read
      // THEN: the German-only class is compiled
      await expectPerLanguageClassInStylesheet(page)
    }
  )

  test(
    'APP-I18N-PER-LANGUAGE-COMPONENTS-004: a component hidden in a language is left out of that language’s page with everything inside it, and drawn in the others',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a shop page whose promotion is hidden in English and German
      await startServerWithSchema(linenShopApp())

      // WHEN: a reader opens the page in each language
      // THEN: French draws it, English and German leave it out
      await expectHiddenComponentLeftOut(page)
    }
  )

  test(
    "APP-I18N-PER-LANGUAGE-COMPONENTS-005: a search list's rows are drawn in the page's language as the server draws them: a child hidden in that language is absent, its per-language props apply, and no other language's copy reaches the page",
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the catalogue's search list, with English props, a row line hidden in English and a German draft
      await startServerWithSchema(catalogueSearchApp())

      // WHEN: a reader opens the English catalogue
      // THEN: each row is drawn as English, and no other language's copy is sent
      await expectSearchRowsDrawnInThePageLanguage(page, executeQuery)
    }
  )

  test(
    'APP-I18N-PER-LANGUAGE-COMPONENTS-REGRESSION: a shop’s page is read in English, French and German, each with its own headline size, packshot and promotion',
    { tag: ['@regression', '@domain:i18n'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the three-language shop, booted once for the rendered steps
      await startServerWithSchema(linenShopApp())

      await test.step('APP-I18N-PER-LANGUAGE-COMPONENTS-001: per-language props replace their own', async () => {
        await expectPerLanguagePropsReplaceTheirOwn(page)
      })

      await test.step('APP-I18N-PER-LANGUAGE-COMPONENTS-002: an image draws its per-language source and alt text', async () => {
        await expectImageDrawsItsPerLanguageSourceAndAlt(page)
      })

      await test.step('APP-I18N-PER-LANGUAGE-COMPONENTS-004: a hidden component is left out of that language', async () => {
        await expectHiddenComponentLeftOut(page)
      })

      await test.step('APP-I18N-PER-LANGUAGE-COMPONENTS-003: a per-language class reaches the stylesheet', async () => {
        // A reboot: the stylesheet is the app's own only when the shared one is not handed in
        await startServerWithSchema(linenShopApp(), {
          mode: 'spawn',
          env: { SOVRIUM_CSS_FILE: '' },
        })
        await expectPerLanguageClassInStylesheet(page)
      })

      await test.step("APP-I18N-PER-LANGUAGE-COMPONENTS-005: a search list's rows are drawn in the page's language", async () => {
        // A reboot: the shop's catalogue, a search list over its products
        await startServerWithSchema(catalogueSearchApp(), { freshDatabase: true })
        await expectSearchRowsDrawnInThePageLanguage(page, executeQuery)
      })
    }
  )
})
