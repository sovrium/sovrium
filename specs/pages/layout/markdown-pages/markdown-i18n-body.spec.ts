/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for inline $t: i18n interpolation in markdown bodies
 *
 * Notes on test bodies:
 *   These specs target inline `$t:key` interpolation in the markdown body
 *   (US-PAGES-LAYOUT-MARKDOWN-PAGES-003, cluster 4). A regex pre-pass
 *   (`markdown-i18n.ts`) runs over the raw markdown BEFORE block parsing,
 *   delegating lookups to the existing `resolveTranslation`
 *   (`src/domain/models/app/languages/translation-resolver.ts`) against
 *   `app.languages.translations`, with fallback-language support. The active
 *   language comes from the request (`/:lang/...` URL prefix routing, the same
 *   surface APP-LANGUAGES-027 uses).
 */

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-006: markdown i18n body', () => {
  test(
    'APP-PAGES-MARKDOWN-070: $t:key in the body resolves against languages.translations',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with translations and a markdown page using $t: in the body
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: { en: { 'docs.cta': 'Get Started' } },
        },
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [],
            markdown: {
              content: '# Docs\n\nReady? $t:docs.cta now.\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders in the default language
      await page.goto('/docs')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the $t: token is replaced with the resolved translation
      await expect(article).toContainText('Ready? Get Started now.')
      await expect(article).not.toContainText('$t:docs.cta')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-071: a $t:key missing in the active language falls back to default',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: French is active but is missing the key; English (fallback) has it
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          fallback: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: { 'docs.note': 'Note' },
            // fr is missing 'docs.note' → falls back to English
            fr: {},
          },
        },
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [],
            markdown: {
              content: '# Docs\n\n$t:docs.note: read carefully.\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders in French
      await page.goto('/fr/docs')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the missing French key falls back to the English translation
      await expect(article).toContainText('Note: read carefully.')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-072: the same source renders the correct language at /en vs /fr',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: bilingual translations for one key used in the markdown body
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: { 'docs.cta': 'Get Started' },
            fr: { 'docs.cta': 'Commencer' },
          },
        },
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [],
            markdown: {
              content: '# Docs\n\nAction: $t:docs.cta\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page is requested in English
      await page.goto('/en/docs')
      const articleEn = page.locator('[data-component="markdown"], article')
      // THEN: English translation renders
      await expect(articleEn).toContainText('Action: Get Started')

      // WHEN: the same page is requested in French
      await page.goto('/fr/docs')
      const articleFr = page.locator('[data-component="markdown"], article')
      // THEN: French translation renders from the same source markdown
      await expect(articleFr).toContainText('Action: Commencer')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-073: $t:key inside emphasis and list items resolves',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: $t: tokens nested inside emphasis and a list item
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: { en: { 'docs.cta': 'Get Started', 'docs.note': 'Note' } },
        },
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [],
            markdown: {
              content: '# Docs\n\n**$t:docs.cta**\n\n- $t:docs.note\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/docs')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: interpolation runs before block parsing, so the token resolves
      // inside both the emphasis and the list item.
      await expect(article.locator('strong', { hasText: 'Get Started' })).toBeVisible()
      await expect(article.locator('li', { hasText: 'Note' })).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-I18N-BODY-REGRESSION: $t: resolution, fallback, per-language rendering, and nested interpolation end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)

      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // Bilingual app: French is present for docs.cta but missing docs.note
      // (forcing fallback). One markdown source covers plain, emphasis, and
      // list-item interpolation.
      await resetPublicSchema()
      await startServerWithSchema({
        name: 'markdown-i18n-body',
        languages: {
          default: 'en',
          fallback: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: { 'docs.cta': 'Get Started', 'docs.note': 'Note' },
            fr: { 'docs.cta': 'Commencer' },
          },
        },
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [],
            markdown: {
              content: '# Docs\n\nAction: $t:docs.cta\n\n**$t:docs.cta**\n\n- $t:docs.note\n',
              layout: 'prose',
            },
          },
        ],
      })

      await test.step('APP-PAGES-MARKDOWN-070: $t: resolves against translations (en)', async () => {
        await page.goto('/en/docs')
        const article = page.locator('[data-component="markdown"], article')
        await expect(article).toContainText('Action: Get Started')
        await expect(article).not.toContainText('$t:docs.cta')
      })

      await test.step('APP-PAGES-MARKDOWN-071: missing fr key falls back to en', async () => {
        await page.goto('/fr/docs')
        const article = page.locator('[data-component="markdown"], article')
        // docs.note has no fr entry → English "Note"
        await expect(article.locator('li', { hasText: 'Note' })).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-072: same source renders fr translation', async () => {
        await page.goto('/fr/docs')
        const article = page.locator('[data-component="markdown"], article')
        await expect(article).toContainText('Action: Commencer')
      })

      await test.step('APP-PAGES-MARKDOWN-073: $t: inside emphasis + list items resolves', async () => {
        await page.goto('/en/docs')
        const article = page.locator('[data-component="markdown"], article')
        await expect(article.locator('strong', { hasText: 'Get Started' })).toBeVisible()
        await expect(article.locator('li', { hasText: 'Note' })).toBeVisible()
      })
    }
  )
})
