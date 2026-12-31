/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Language Validation
 *
 * Source: docs/user-stories/as-developer/internationalization/multi-language-apps.md
 *
 * Validates that the i18n configuration catches invalid language settings
 * at schema validation time, before the server starts serving pages.
 */

test.describe('US-I18N-MULTI-LANGUAGE-APPS-002: Language Validation', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-LANGUAGES-011: Validation fails when default language not in supported array',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Languages config where default 'de' is not in supported array
      // WHEN: Attempting to start the server
      // THEN: Schema validation rejects because default language is not in supported list
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'de',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-LANGUAGES-012: Validation fails when fallback language not in supported array',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Languages config where fallback 'ja' is not in supported array
      // WHEN: Attempting to start the server
      // THEN: Validation rejects because fallback language is unsupported
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            fallback: 'ja',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-LANGUAGES-013: App automatically uses default language as fallback',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Languages config with no explicit fallback (should default to default language)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: { 'nav.home': 'Home' },
            // fr is missing 'nav.home' — should fall back to English
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Test', lang: 'fr-FR' },
            components: [{ type: 'link', children: ['$t:nav.home'] }],
          },
        ],
      })

      // WHEN: Page loads in French without a French translation for nav.home
      await page.goto('/')

      // THEN: Falls back to English 'Home' text
      await expect(page.locator('a[data-translation-key="nav.home"]')).toHaveText('Home')
    }
  )

  test(
    'APP-LANGUAGES-014: App shows English text when French translation is missing',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App with English and French, but French is missing a translation key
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
            en: { 'page.title': 'Welcome to the app', 'page.description': 'A great app' },
            fr: { 'page.title': 'Bienvenue' },
            // fr is missing 'page.description' — should fall back to English
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Test', lang: 'fr-FR' },
            components: [
              { type: 'text', element: 'h1', children: ['$t:page.title'] },
              { type: 'text', element: 'p', children: ['$t:page.description'] },
            ],
          },
        ],
      })

      // WHEN: Page loads in French
      await page.goto('/')

      // THEN: Translated key shows French, missing key falls back to English
      await expect(page.locator('h1')).toHaveText('Bienvenue')
      await expect(page.locator('p')).toHaveText('A great app')
    }
  )

  test(
    'APP-LANGUAGES-015: App applies RTL-aware theme tokens for Arabic/Hebrew',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App with Arabic language (RTL direction)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'ar',
          supported: [{ code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl' }],
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Test', lang: 'ar-SA' },
            components: [{ type: 'text', element: 'p', children: ['مرحبا'] }],
          },
        ],
      })

      // WHEN: Page loads with RTL language
      await page.goto('/')

      // THEN: The HTML dir attribute is set to 'rtl'
      const dir = await page.evaluate(() => document.documentElement.getAttribute('dir'))
      expect(dir).toBe('rtl')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-LANGUAGES-VALIDATION-REGRESSION: language validation catches configuration errors',
    { tag: ['@regression', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('APP-LANGUAGES-011: rejects default language not in supported array', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            languages: {
              default: 'de',
              supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-LANGUAGES-012: rejects fallback language not in supported array', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            languages: {
              default: 'en',
              fallback: 'ja',
              supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-LANGUAGES-013: defaults to default language as fallback', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test' },
              components: [{ type: 'text', element: 'p', children: ['Hello'] }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('p')).toHaveText('Hello')
      })

      await test.step('APP-LANGUAGES-014: English fallback for missing French translation', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            fallback: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            translations: { en: { msg: 'Hello' }, fr: {} },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test', lang: 'fr-FR' },
              components: [{ type: 'text', element: 'p', children: ['$t:msg'] }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('p')).toHaveText('Hello')
      })

      await test.step('APP-LANGUAGES-015: RTL direction applied for Arabic', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'ar',
            supported: [{ code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl' }],
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test', lang: 'ar-SA' },
              components: [{ type: 'text', element: 'p', children: ['مرحبا'] }],
            },
          ],
        })
        await page.goto('/')
        const dir = await page.evaluate(() => document.documentElement.getAttribute('dir'))
        expect(dir).toBe('rtl')
      })
    }
  )
})
