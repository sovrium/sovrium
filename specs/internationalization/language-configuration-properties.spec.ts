/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Language Configuration
 *
 * Source: src/domain/models/app/languages.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (8 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

const britishCampaignsApp = {
  name: 'admissions-office',
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-GB', label: 'English' }],
  },
  tables: [
    {
      name: 'campaigns',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'campaign', type: 'single-line-text' },
        { name: 'launched_at', type: 'datetime' },
        { name: 'closes_at', type: 'datetime' },
      ],
    },
  ],
  pages: [
    {
      name: 'campaigns',
      path: '/campaigns',
      components: [
        {
          type: 'table',
          dataSource: { table: 'campaigns' },
          columns: [
            { field: 'campaign', label: 'Campaign' },
            { field: 'launched_at', label: 'Launched' },
            { field: 'closes_at', label: 'Closes', format: 'long-date' },
          ],
        },
      ],
    },
  ],
} as const

const ONE_BRITISH_CAMPAIGN =
  "INSERT INTO campaigns (campaign, launched_at, closes_at) VALUES ('Open day Turin', '2026-03-15 14:30:00', '2026-04-30 18:00:00')"

/**
 * A bilingual archive whose page pins NO `meta.lang`: the page has to take the
 * language the request is answered in, and its grid has to follow. The grid
 * carries one date (`short-date`, a past year so the year is always printed)
 * and one size (`bytes`, with a decimal), the two cells whose spelling differs
 * most visibly between English and French.
 */
const bilingualArchiveApp = (options: { readonly detectBrowser: boolean }) => ({
  name: 'records-archive',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    detectBrowser: options.detectBrowser,
  },
  tables: [
    {
      name: 'archived_files',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'file_name', type: 'single-line-text' as const },
        { name: 'archived_at', type: 'datetime' as const },
        { name: 'size_bytes', type: 'integer' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'archive',
      path: '/archive',
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'archived_files' },
          columns: [
            { field: 'file_name', label: 'File' },
            { field: 'archived_at', label: 'Archived', format: 'short-date' as const },
            { field: 'size_bytes', label: 'Size', format: 'bytes' as const },
          ],
        },
      ],
    },
  ],
})

const ONE_ARCHIVED_FILE =
  "INSERT INTO archived_files (file_name, archived_at, size_bytes) VALUES ('Bilan annuel.pdf', '2025-09-22 12:00:00', 1536)"

/** The archive row's date and size cells. */
const archiveCells = (page: Page) => {
  const row = page.getByRole('row').filter({ hasText: 'Bilan annuel.pdf' })
  return {
    date: row.locator('td[data-field="archived_at"]'),
    size: row.locator('td[data-field="size_bytes"]'),
  }
}

/** The page answered in French: the declared locale, a French date, a decimal comma. */
const expectArchiveInFrench = async (page: Page) => {
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
  const { date, size } = archiveCells(page)
  await expect(date).toHaveText('22 sept. 2025')
  await expect(size).toHaveText('1,5 ko')
}

/** The page answered in English: the declared locale, an English date, a decimal point. */
const expectArchiveInEnglish = async (page: Page) => {
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  const { date, size } = archiveCells(page)
  await expect(date).toHaveText('Sep 22, 2025')
  await expect(size).toHaveText('1.5 KB')
}

test.describe('US-I18N-MULTI-LANGUAGE-APPS-005: Language Configuration', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-LANGUAGES-CONFIG-001: should be valid with LTR direction by default',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a language config for English (en-US)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            {
              code: 'en',
              locale: 'en-US',
              label: 'English',
            },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'language-switcher' }],
          },
        ],
      })

      // WHEN: language is defined with code and label
      await page.goto('/')

      // THEN: it should be valid with LTR direction by default
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
      await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
    }
  )

  test(
    'APP-LANGUAGES-CONFIG-002: should support right-to-left text rendering',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a language config for Arabic (ar-SA) with rtl direction
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'ar',
          supported: [
            {
              code: 'ar',
              locale: 'ar-SA',
              label: 'العربية',
              direction: 'rtl',
            },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'ar-SA', title: 'Test', description: 'Test page' },
            components: [{ component: 'language-switcher' }],
          },
        ],
      })

      // WHEN: language is defined with RTL direction
      await page.goto('/')

      // THEN: it should support right-to-left text rendering
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(page.locator('[data-testid="current-language"]')).toHaveText('العربية')
      await expect(page.locator('body')).toHaveCSS('direction', 'rtl')
    }
  )

  test(
    'APP-LANGUAGES-CONFIG-003: should be valid with 2-letter code',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a language config with 2-letter code (en)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            {
              code: 'en',
              label: 'English',
            },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'language-switcher' }],
          },
        ],
      })

      // WHEN: language code uses ISO 639-1 format without country
      await page.goto('/')

      // THEN: it should be valid
      await expect(page.locator('[data-testid="language-code"]')).toHaveText('en')
      await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
    }
  )

  test(
    'APP-LANGUAGES-CONFIG-004: should be valid with country-specific format',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a language config with 4-letter code (en-US)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            {
              code: 'en',
              locale: 'en-US',
              label: 'English (United States)',
            },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'language-switcher' }],
          },
        ],
      })

      // WHEN: language code includes country code
      await page.goto('/')

      // THEN: it should be valid with country-specific format
      await expect(page.locator('[data-testid="language-code"]')).toHaveText('en-US')
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
    }
  )

  test(
    'APP-LANGUAGES-CONFIG-005: should display the flag in language switcher',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a language config with flag emoji (🇫🇷)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'fr',
          supported: [
            {
              code: 'fr',
              locale: 'fr-FR',
              label: 'Français',
              direction: 'ltr',
              flag: '🇫🇷',
            },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'language-switcher' }],
          },
        ],
      })

      // WHEN: flag is provided as unicode emoji
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()

      // THEN: it should display the flag in language switcher
      await expect(page.locator('[data-testid="language-flag"]')).toHaveText('🇫🇷')
      await expect(page.locator('[data-testid="language-option-fr-FR"]')).toContainText('🇫🇷')
    }
  )

  test(
    'APP-LANGUAGES-CONFIG-006: should load the flag image from the path',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a language config with flag icon path (/flags/es.svg)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'es',
          supported: [
            {
              code: 'es',
              locale: 'es-ES',
              label: 'Español',
              direction: 'ltr',
              flag: '/flags/es.svg',
            },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'language-switcher' }],
          },
        ],
      })

      // WHEN: flag is provided as file path
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()

      // THEN: it should load the flag image from the path
      await expect(page.locator('[data-testid="language-flag-img"]')).toHaveAttribute(
        'src',
        '/flags/es.svg'
      )
      // THEN: assertion
      await expect(page.locator('[data-testid="language-flag-img"]')).toBeVisible()
    }
  )

  test(
    'APP-LANGUAGES-CONFIG-007: should display correctly in all character sets',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a language config with native language label (Français, Español, العربية)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English' },
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
            { code: 'es', locale: 'es-ES', label: 'Español' },
            { code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl' },
            { code: 'zh', locale: 'zh-CN', label: '中文' },
            { code: 'ja', locale: 'ja-JP', label: '日本語' },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'language-switcher' }],
          },
        ],
      })

      // WHEN: label uses the language's native name
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()

      // THEN: it should display correctly in all character sets
      await expect(page.locator('[data-testid="language-option-fr-FR"]')).toContainText('Français')
      await expect(page.locator('[data-testid="language-option-es-ES"]')).toContainText('Español')
      await expect(page.locator('[data-testid="language-option-ar-SA"]')).toContainText('العربية')
      await expect(page.locator('[data-testid="language-option-zh-CN"]')).toContainText('中文')
      await expect(page.locator('[data-testid="language-option-ja-JP"]')).toContainText('日本語')
    }
  )

  test(
    'APP-LANGUAGES-CONFIG-008: should use default LTR direction and no flag',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a minimal language config with only code and label
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            {
              code: 'en',
              locale: 'en-US',
              label: 'English',
            },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [{ component: 'language-switcher' }],
          },
        ],
      })

      // WHEN: direction and flag are omitted
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()

      // THEN: it should use default LTR direction and no flag
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
      await expect(page.locator('[data-testid="language-flag"]')).toBeHidden()
      await expect(page.locator('[data-testid="language-option-en-US"]')).toContainText('English')
    }
  )

  // ============================================================================
  // DATES FOLLOW THE DECLARED LOCALE
  // `supported[].locale` is the one lever an app has over how its pages write
  // a date: it becomes `<html lang>`, and every date the pages format reads the
  // page language. There is no second, app-level `locale` option.
  // ============================================================================

  // A declared column reads the page language: this pins the LEVER end to end.
  test(
    'APP-LANGUAGES-072: a supported language declaring locale en-GB makes the grids of a page with no meta.lang write their dates in British English',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app speaking one language, English, declared with the
      // British locale — and a campaigns page that pins no `meta.lang` — whose
      // grid shows two dates: the launch through the datetime field's own cell,
      // and the close through an authored `long-date` column format
      await startServerWithSchema(britishCampaignsApp)
      await executeQuery(ONE_BRITISH_CAMPAIGN)

      // WHEN: a reader opens the campaigns page
      await page.goto('/campaigns')
      const row = page.getByRole('row').filter({ hasText: 'Open day Turin' })
      await expect(row).toBeVisible()

      // THEN: the page declares the British locale
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-GB')

      // AND: both dates are written the British way — day before month, month
      // in English — and neither the US order nor another language's months
      await expect(row.getByRole('cell').nth(1)).toContainText('15 Mar 2026')
      await expect(row.getByRole('cell').nth(2)).toContainText('30 April 2026')
      await expect(row).not.toContainText('Mar 15')
      await expect(row).not.toContainText('April 30')
    }
  )

  // ============================================================================
  // A PAGE WITHOUT meta.lang SPEAKS THE REQUEST'S LANGUAGE
  // A page that pins no language is answered in the language the request
  // resolved to — the `/{lang}/` prefix, else the remembered choice, else the
  // browser's Accept-Language, else `languages.default` — spelled as that
  // language's declared `locale`. Its locale-aware cells follow `<html lang>`.
  // ============================================================================

  test(
    'APP-LANGUAGES-079: a page without meta.lang reached under /fr/ renders in French, and its date and size cells follow',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bilingual archive (English by default, French declared as
      // `fr-FR`) whose archive page pins no `meta.lang`, holding one file
      // archived on 22 September 2025 and weighing 1536 bytes. Browser
      // detection is off, so the only signal is the one each request carries.
      await startServerWithSchema(bilingualArchiveApp({ detectBrowser: false }))
      await executeQuery(ONE_ARCHIVED_FILE)

      // WHEN: a reader opens the page at its plain address
      await page.goto('/archive')

      // THEN: it answers in the default language, spelled as its declared
      // locale, and the grid writes the date and the size the English way.
      // This is the control: without it, a page that answered French on every
      // path would satisfy the assertions below.
      await expectArchiveInEnglish(page)

      // WHEN: the same page is reached under the French prefix
      await page.goto('/fr/archive')

      // THEN: the document declares French, as the declared `fr-FR`
      // AND: the cells follow it — a French month, and a size with a decimal
      // comma and the octet symbol. A page that printed `<html lang="fr-FR">`
      // around English cells would have changed its label and nothing else.
      await expectArchiveInFrench(page)
    }
  )

  test(
    'APP-LANGUAGES-080: a page without meta.lang renders in the remembered language, and its date and size cells follow',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same bilingual archive, browser detection off and choices
      // remembered, with nothing remembered yet
      await startServerWithSchema(bilingualArchiveApp({ detectBrowser: false }))
      await executeQuery(ONE_ARCHIVED_FILE)
      await page.goto('/archive')
      await expectArchiveInEnglish(page)

      // WHEN: this browser has remembered French — written as the preference
      // cookie rather than driven through a switcher, because this is the
      // server's contract and not the control's
      await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: page.url() }])
      await page.goto('/archive')

      // THEN: the page the reader lands on — in place or by a redirect to its
      // French address, either is the language chain's to decide — declares
      // French and writes its cells in French
      await expectArchiveInFrench(page)
    }
  )

  test.describe('with a French browser', () => {
    test.use({ browserLocale: 'fr-FR' })

    test(
      'APP-LANGUAGES-081: a page without meta.lang renders in the browser-detected language, and its date and size cells follow',
      { tag: ['@spec', '@domain:i18n'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: the same bilingual archive with browser detection ON, reached
        // by a browser whose Accept-Language is French and which has
        // remembered nothing
        await startServerWithSchema(bilingualArchiveApp({ detectBrowser: true }))
        await executeQuery(ONE_ARCHIVED_FILE)

        // WHEN: that reader opens the page at its plain address
        await page.goto('/archive')

        // THEN: the page they land on declares French and writes its cells in
        // French — detection is a step of the same chain as the prefix and
        // the remembered choice, not a separate path that only the home page
        // takes
        await expectArchiveInFrench(page)
      }
    )
  })

  // ============================================================================
  // REGRESSION TEST (@regression) ONE OPTIMIZED test verifying components work
  // together efficiently See the individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-LANGUAGES-CONFIG-REGRESSION: user can complete full language-config workflow',
    { tag: ['@regression', '@domain:i18n'] },
    async ({ browser, page, startServerWithSchema, executeQuery }) => {
      // This test starts 9 server processes - triple timeout for CI stability
      test.slow()

      await test.step('APP-LANGUAGES-CONFIG-001: Valid with LTR direction by default', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              {
                code: 'en',
                locale: 'en-US',
                label: 'English',
              },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
      })

      await test.step('APP-LANGUAGES-CONFIG-008: Use default LTR direction and no flag', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            languages: {
              default: 'en',
              supported: [
                {
                  code: 'en',
                  locale: 'en-US',
                  label: 'English',
                },
              ],
            },
            components: [
              {
                name: 'language-switcher',
                type: 'language-switcher',
              },
            ],
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
                components: [{ component: 'language-switcher' }],
              },
            ],
          },
          { reuseIfSame: true }
        )
        await page.goto('/')
        await page.locator('[data-testid="language-switcher"]').click()
        await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
        await expect(page.locator('[data-testid="language-flag"]')).toBeHidden()
        await expect(page.locator('[data-testid="language-option-en-US"]')).toContainText('English')
      })

      await test.step('APP-LANGUAGES-CONFIG-002: Support right-to-left text rendering', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'ar',
            supported: [
              {
                code: 'ar',
                locale: 'ar-SA',
                label: 'العربية',
                direction: 'rtl',
              },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'ar-SA', title: 'Test', description: 'Test page' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('العربية')
        await expect(page.locator('body')).toHaveCSS('direction', 'rtl')
      })

      await test.step('APP-LANGUAGES-CONFIG-003: Valid with 2-letter code', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              {
                code: 'en',
                label: 'English',
              },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('[data-testid="language-code"]')).toHaveText('en')
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
      })

      await test.step('APP-LANGUAGES-CONFIG-004: Valid with country-specific format', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              {
                code: 'en',
                locale: 'en-US',
                label: 'English (United States)',
              },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('[data-testid="language-code"]')).toHaveText('en-US')
        await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
      })

      await test.step('APP-LANGUAGES-CONFIG-005: Display flag in language switcher', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'fr',
            supported: [
              {
                code: 'fr',
                locale: 'fr-FR',
                label: 'Français',
                direction: 'ltr',
                flag: '🇫🇷',
              },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
        await page.goto('/')
        await page.locator('[data-testid="language-switcher"]').click()
        await expect(page.locator('[data-testid="language-flag"]')).toHaveText('🇫🇷')
        await expect(page.locator('[data-testid="language-option-fr-FR"]')).toContainText('🇫🇷')
      })

      await test.step('APP-LANGUAGES-CONFIG-006: Load flag image from path', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'es',
            supported: [
              {
                code: 'es',
                locale: 'es-ES',
                label: 'Español',
                direction: 'ltr',
                flag: '/flags/es.svg',
              },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
        await page.goto('/')
        await page.locator('[data-testid="language-switcher"]').click()
        await expect(page.locator('[data-testid="language-flag-img"]')).toHaveAttribute(
          'src',
          '/flags/es.svg'
        )
        await expect(page.locator('[data-testid="language-flag-img"]')).toBeVisible()
      })

      await test.step('APP-LANGUAGES-CONFIG-007: Display correctly in all character sets', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English' },
              { code: 'fr', locale: 'fr-FR', label: 'Français' },
              { code: 'es', locale: 'es-ES', label: 'Español' },
              { code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl' },
              { code: 'zh', locale: 'zh-CN', label: '中文' },
              { code: 'ja', locale: 'ja-JP', label: '日本語' },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
        await page.goto('/')
        await page.locator('[data-testid="language-switcher"]').click()
        await expect(page.locator('[data-testid="language-option-fr-FR"]')).toContainText(
          'Français'
        )
        await expect(page.locator('[data-testid="language-option-es-ES"]')).toContainText('Español')
        await expect(page.locator('[data-testid="language-option-ar-SA"]')).toContainText('العربية')
        await expect(page.locator('[data-testid="language-option-zh-CN"]')).toContainText('中文')
        await expect(page.locator('[data-testid="language-option-ja-JP"]')).toContainText('日本語')
      })

      await test.step('APP-LANGUAGES-072: a supported locale en-GB makes a grid write its dates in British English', async () => {
        await startServerWithSchema(britishCampaignsApp)
        await executeQuery(ONE_BRITISH_CAMPAIGN)
        await page.goto('/campaigns')
        await expect(page.locator('html')).toHaveAttribute('lang', 'en-GB')
        const row = page.getByRole('row').filter({ hasText: 'Open day Turin' })
        await expect(row.getByRole('cell').nth(1)).toContainText('15 Mar 2026')
        await expect(row.getByRole('cell').nth(2)).toContainText('30 April 2026')
      })

      await test.step('Setup: a bilingual archive whose page pins no meta.lang', async () => {
        // A clean jar: the switcher steps above ran on this origin, and a
        // remembered choice left behind would outrank everything below.
        await page.context().clearCookies()
        // A fresh database: the British campaigns above are not part of this app.
        await startServerWithSchema(bilingualArchiveApp({ detectBrowser: true }), {
          freshDatabase: true,
        })
        await executeQuery(ONE_ARCHIVED_FILE)
      })

      await test.step('APP-LANGUAGES-079: the plain address answers English, the /fr/ address French', async () => {
        await page.goto('/archive')
        await expectArchiveInEnglish(page)
        await page.goto('/fr/archive')
        await expectArchiveInFrench(page)
      })

      await test.step('APP-LANGUAGES-081: a French Accept-Language makes the plain address answer French', async () => {
        // A browser whose locale is French. Chromium writes Accept-Language from
        // the context locale and overrides an extra header with it, so the
        // French browser has to be its own context rather than a header on
        // this page.
        const french = await browser.newContext({ locale: 'fr-FR' })
        const frenchPage = await french.newPage()
        await frenchPage.goto(new URL('/archive', page.url()).href)
        await expectArchiveInFrench(frenchPage)
        await french.close()
      })

      await test.step('APP-LANGUAGES-080: a remembered French choice makes the plain address answer French', async () => {
        await page.goto('/archive')
        await expectArchiveInEnglish(page)
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: page.url() }])
        await page.goto('/archive')
        await expectArchiveInFrench(page)
      })
    }
  )
})
