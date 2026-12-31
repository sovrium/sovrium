/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

// Extend Window interface to include APP_LANGUAGES global
declare global {
  interface Window {
    APP_LANGUAGES?: {
      default: string
      supported: Array<{ code: string; label: string; direction: string }>
      detectBrowser?: boolean
      fallback?: string
    }
  }
}

/**
 * E2E Tests for Languages Configuration
 *
 * Source: src/domain/models/app/languages.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (22 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * Extract the TEXT CONTENT of the first `<tag>` in a raw SSR document.
 *
 * Deliberately NOT a substring search over the whole document. Every
 * translatable element also carries a `data-translations="{"en":…,"fr":…}"`
 * attribute holding EVERY locale's string — that payload is what lets
 * `language-switcher.js` repaint without a round trip — so
 * `html.includes('Réglages opérateur')` is true on a page that rendered
 * English, and an absence sweep for a translated word can never pass.
 *
 * `language-url-routing.spec.ts` holds the same helper: a copy rather than a
 * dependency between the two files.
 */
function firstElementText(html: string, tag: string): string | undefined {
  return new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(html)?.[1]
}

/** Extract the `lang` attribute of the document's `<html>` element. */
function documentLang(html: string): string | undefined {
  return /<html[^>]*\slang="([^"]*)"/.exec(html)?.[1]
}

/**
 * Forget the remembered language — BOTH halves of it.
 *
 * The switcher writes a server-readable cookie beside the `localStorage` key
 * (APP-LANGUAGES-055): a step that cleared only the browser store would leave
 * the SERVER composing the previously-chosen language.
 *
 * Scoped to the one cookie by name rather than `clearCookies()` — several tests
 * here hold a session, and dropping it would 404 the console surfaces they read.
 */
async function forgetLanguagePreference(page: Page): Promise<void> {
  await page.evaluate(() => localStorage.clear())
  await page.context().clearCookies({ name: 'sovrium_language' })
}

test.describe('US-I18N-MULTI-LANGUAGE-APPS-001: Languages Configuration', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-LANGUAGES-001: should use English as the only available language',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with default language en-US and one supported language
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            {
              code: 'en',
              locale: 'en-US',
              label: 'English',
              direction: 'ltr',
            },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
            props: {
              variant: 'dropdown',
            },
          },
        ],
        pages: [
          {
            name: 'Home',
            path: '/',
            components: [
              {
                component: 'language-switcher',
              },
            ],
          },
        ],
      })

      // WHEN: app is configured with minimal language setup
      await page.goto('/')

      // THEN: it should use English as the only available language
      await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
      await expect(page.locator('[data-testid="language-option"]')).toHaveCount(1)
    }
  )

  test(
    'APP-LANGUAGES-002: should be able to switch between all three languages',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with default en-US and supported languages [en-US, fr-FR, es-ES]
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr' },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
            props: {
              variant: 'dropdown',
            },
          },
        ],
        pages: [
          {
            name: 'Home',
            path: '/',
            components: [
              {
                component: 'language-switcher',
              },
            ],
          },
        ],
      })

      // WHEN: app is configured with multiple languages
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()

      // THEN: users should be able to switch between all three languages.
      //
      // ─── THIS TEST DEPENDS ON THE TRIGGER, NOT ONLY ON THE SWITCH ──────────
      //
      // An unprefixed selection RELOADS the page (APP-LANGUAGES-064), so the two
      // `current-language` reads below hold the label the server renders: the
      // server's trigger must reflect the active language. APP-LANGUAGES-008 depends
      // on it too.
      await expect(page.locator('[data-testid="language-option"]')).toHaveCount(3)
      await page.locator('[data-testid="language-option-fr-FR"]').click()
      await expect(page.locator('[data-testid="current-language"]')).toHaveText('Français')
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-es-ES"]').click()
      // THEN: assertion
      await expect(page.locator('[data-testid="current-language"]')).toHaveText('Español')
    }
  )

  test(
    'APP-LANGUAGES-003: should display the English fallback text',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with translations where French is missing a key
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          fallback: 'en',
          translations: {
            en: {
              welcome: 'Welcome',
              goodbye: 'Goodbye',
            },
            fr: {
              welcome: 'Bienvenue',
              // 'goodbye' is intentionally missing to trigger fallback
            },
          },
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
            props: {
              variant: 'dropdown',
            },
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                component: 'language-switcher',
              },
              {
                type: 'container',
                children: [
                  {
                    type: 'text',
                    element: 'span',
                    props: { 'data-testid': 'welcome-text' },
                    // '$t:welcome' resolves to translations['fr-FR']['welcome'] = 'Bienvenue'
                    children: ['$t:welcome'],
                  },
                  {
                    type: 'text',
                    element: 'span',
                    props: { 'data-testid': 'goodbye-text' },
                    // '$t:goodbye' missing in fr-FR, falls back to translations['en-US']['goodbye'] = 'Goodbye'
                    children: ['$t:goodbye'],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: a translation is missing for the current language
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()

      // THEN: it should display French for existing translation and English fallback for missing
      await expect(page.locator('[data-testid="welcome-text"]')).toHaveText('Bienvenue')
      await expect(page.locator('[data-testid="goodbye-text"]')).toHaveText('Goodbye')
    }
  )

  test.describe('with French browser locale', () => {
    test.use({ browserLocale: 'fr-FR' })

    test(
      "APP-LANGUAGES-004: should automatically detect and set the browser's preferred language",
      { tag: ['@spec', '@domain:i18n'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: an app with detectBrowser set to true
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            detectBrowser: true,
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: {
                variant: 'dropdown',
              },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test', description: 'Test page' },
              components: [
                {
                  component: 'language-switcher',
                },
              ],
            },
          ],
        })

        // WHEN: user visits the site for the first time with browser locale set to French
        await page.goto('/')

        // Clear localStorage to ensure clean slate
        await forgetLanguagePreference(page)
        await page.reload()

        // Wait for vanilla JS script to update the DOM
        // The script is deferred and may take a moment to execute
        await page.waitForTimeout(500)

        // THEN: it should automatically detect and set the browser's preferred language
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('Français')
      }
    )

    test(
      'APP-LANGUAGES-005: should use the default language without auto-detection',
      { tag: ['@spec', '@domain:i18n'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: an app with detectBrowser set to false
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            detectBrowser: false,
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: {
                variant: 'dropdown',
              },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                {
                  component: 'language-switcher',
                },
              ],
            },
          ],
        })

        // WHEN: user visits the site with browser locale set to French but detectBrowser=false
        await page.goto('/')

        // THEN: it should use the default language without auto-detection
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
      }
    )
  }) // close describe block

  test(
    'APP-LANGUAGES-006: should remember the choice in localStorage for future visits',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual app with a language switcher
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
            props: {
              variant: 'dropdown',
            },
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                component: 'language-switcher',
              },
            ],
          },
        ],
      })

      // WHEN: user manually selects a language
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()

      // THEN: it should remember the choice in localStorage for future visits
      const storedLanguage = await page.evaluate(() => localStorage.getItem('sovrium_language'))
      expect(storedLanguage).toBe('fr')

      // Reload and verify persistence
      await page.reload()
      // THEN: assertion
      await expect(page.locator('[data-testid="current-language"]')).toHaveText('Français')
    }
  )

  test(
    'APP-LANGUAGES-007: persistSelection is refused when the config is read, saying the reader’s choice is always remembered',
    { tag: ['@spec', '@domain:i18n'] },
    async () => {
      // GIVEN: an app written for 0.47 that turned remembering the choice off
      const config = {
        name: 'museum-guide',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          persistSelection: false,
        },
        pages: [{ name: 'home', path: '/', components: [] }],
      }

      // WHEN: the config is validated
      // THEN: it is refused, naming the key and the behaviour that replaces it
      await expectValidateRefuses(config, [
        '`persistSelection` has been removed',
        'always remembered',
      ])
    }
  )

  test(
    'APP-LANGUAGES-100: choosing a language on an unprefixed page composes it in that language at the same address, and the next visit to that address opens in it',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual app whose unprefixed page holds a translated heading
      //        and a Markdown translation
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: {
              'visit.title': 'Plan your visit',
              'visit.steps': 'Before you come.\n\n- Book a slot\n- Bring your ticket',
            },
            fr: {
              'visit.title': 'Préparer votre visite',
              'visit.steps': 'Avant de venir.\n\n- Réservez un créneau\n- Apportez votre billet',
            },
          },
        },
        components: [
          { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
        ],
        pages: [
          {
            id: '1',
            name: 'visit',
            path: '/visit',
            meta: { title: 'Visit', description: 'Plan your visit' },
            components: [
              { component: 'language-switcher' },
              { type: 'text', element: 'h1', content: '$t:visit.title' },
              {
                type: 'text',
                content: '$t:visit.steps',
                props: { id: 'steps', format: 'markdown' },
              },
            ],
          },
        ],
      })
      await page.goto('/visit')

      // WHEN: the reader chooses Français
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()

      // THEN: they stay on the same address, composed in French
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      await expect(page).toHaveURL(/\/visit$/)
      await expect(page.getByRole('heading', { name: 'Préparer votre visite' })).toBeVisible()

      // AND: the Markdown is the French list, which only a composed page can show
      await expect(page.locator('#steps li')).toHaveText([
        'Réservez un créneau',
        'Apportez votre billet',
      ])

      // AND: the choice is remembered where the server reads it
      const cookies = await page.context().cookies()
      expect(cookies.map((cookie) => cookie.name)).toContain('sovrium_language')

      // WHEN: the reader comes back to the bare address
      await page.goto('/visit')

      // THEN: it opens in French again
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      await expect(page.locator('#steps li')).toHaveText([
        'Réservez un créneau',
        'Apportez votre billet',
      ])
    }
  )

  test(
    'APP-LANGUAGES-008: should flip between LTR and RTL direction',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with supported languages including RTL (ar-SA) and LTR (en-US)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl' },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
            props: {
              variant: 'dropdown',
            },
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                component: 'language-switcher',
              },
            ],
          },
        ],
      })

      // WHEN: user switches between English and Arabic
      await page.goto('/')
      // THEN: assertion
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')

      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-ar-SA"]').click()

      // THEN: the entire app layout should flip between LTR and RTL direction. An
      //       unprefixed selection is a reload (APP-LANGUAGES-064): the server writes
      //       `dir` from `supported[].direction`, and the trigger's label (see the
      //       note on APP-LANGUAGES-002).
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      await expect(page.locator('[data-testid="current-language"]')).toHaveText('العربية')
    }
  )

  test(
    'APP-LANGUAGES-009: should display all languages with their native labels and flags',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with 5+ supported languages from different regions
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr', flag: '🇺🇸' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr', flag: '🇫🇷' },
            { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr', flag: '🇪🇸' },
            { code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl', flag: '🇸🇦' },
            { code: 'zh', locale: 'zh-CN', label: '中文', direction: 'ltr', flag: '🇨🇳' },
            { code: 'ja', locale: 'ja-JP', label: '日本語', direction: 'ltr', flag: '🇯🇵' },
          ],
        },
        components: [
          {
            name: 'language-switcher',
            type: 'language-switcher',
            props: {
              variant: 'dropdown',
            },
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
            components: [
              {
                component: 'language-switcher',
              },
            ],
          },
        ],
      })

      // WHEN: user opens language switcher
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()

      // THEN: all languages should be displayed with their native labels and flags
      await expect(page.locator('[data-testid="language-option"]')).toHaveCount(6)
      await expect(page.locator('[data-testid="language-option-en-US"]')).toContainText('English')
      await expect(page.locator('[data-testid="language-option-en-US"]')).toContainText('🇺🇸')
      await expect(page.locator('[data-testid="language-option-ar-SA"]')).toContainText('العربية')
      await expect(page.locator('[data-testid="language-option-zh-CN"]')).toContainText('中文')
    }
  )

  test.describe('with French browser locale for seamless UX', () => {
    test.use({ browserLocale: 'fr-FR' })

    test(
      'APP-LANGUAGES-010: should provide seamless multi-language UX with auto-detection, persistence, and fallback',
      { tag: ['@spec', '@domain:i18n'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: an app with all features enabled (detectBrowser, fallback; the choice is always remembered)
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr' },
            ],
            fallback: 'en',
            detectBrowser: true,
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: {
                variant: 'dropdown',
              },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test', description: 'Test page' },
              components: [
                {
                  component: 'language-switcher',
                },
              ],
            },
          ],
        })

        // WHEN: language configuration is fully utilized with browser locale set to French
        await page.goto('/')

        // THEN: it should provide seamless multi-language UX
        // Auto-detection: Should detect French from browser
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('Français')

        // Persistence: Change to Spanish and verify it's stored
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-es-ES"]').click()
        const storedLanguage = await page.evaluate(() => localStorage.getItem('sovrium_language'))
        // THEN: assertion
        expect(storedLanguage).toBe('es')

        // Reload to verify persistence works
        await page.reload()
        // THEN: assertion
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('Español')

        // Fallback: the declared fallback language is exposed on the switcher
        // as an attribute, never printed as a visible line under it
        // THEN: assertion
        await expect(page.locator('[data-testid="language-switcher"]')).toHaveAttribute(
          'data-fallback-language',
          'en'
        )
      }
    )
  }) // close describe block

  // ============================================================================
  // Language Subdirectory Routing Tests
  // ============================================================================

  // A SIBLING @regression rather than a step in the main one: `browserLocale` is
  // a `test.use()` fixture fixed at describe/test level and cannot be changed
  // mid-test, so the auto-detection criterion is unreachable from a regression
  // running under the default locale. Coverage is checked COLLECTIVELY across a
  // file's @regression tests, which is what makes the split work.
  test.describe('with French browser locale (non-default)', () => {
    test.use({ browserLocale: 'fr-FR' })

    test(
      'US-I18N-MULTI-LANGUAGE-APPS-REGRESSION-2: detection, persistence and fallback under a non-default browser locale',
      { tag: ['@regression', '@domain:i18n'] },
      async ({ page, startServerWithSchema }) => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr' },
            ],
            fallback: 'en',
            detectBrowser: true,
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test', description: 'Test page' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })

        await test.step('APP-LANGUAGES-010: auto-detection, persistence and fallback together', async () => {
          await page.goto('/')

          // Auto-detection: French comes from the browser, not from `default`,
          // which is `en` -- so 'Français' here can only have come from the header.
          await expect(page.locator('[data-testid="current-language"]')).toHaveText('Français')

          // Persistence: switch to Spanish and confirm it is stored...
          await page.locator('[data-testid="language-switcher"]').click()
          await page.locator('[data-testid="language-option-es-ES"]').click()
          const stored = await page.evaluate(() => localStorage.getItem('sovrium_language'))
          expect(stored).toBe('es')

          // ...and survives a reload, which is the half that distinguishes a
          // stored preference from a merely-rendered one.
          await page.reload()
          await expect(page.locator('[data-testid="current-language"]')).toHaveText('Español')

          // Fallback: the declared fallback is exposed as an attribute on the
          // switcher, never printed as a visible line under it.
          await expect(page.locator('[data-testid="language-switcher"]')).toHaveAttribute(
            'data-fallback-language',
            'en'
          )
        })
      }
    )
  })

  // ============================================================================
  // SERVER-SIDE PERSISTENCE (-055 .. -057)
  //
  // ─── WHY THESE ASSERT THE SERVER'S BYTES AND NEVER THE HYDRATED DOM ───────
  //
  // `-006` above already proves the choice survives a reload, and it proves it
  // against `[data-testid="current-language"]` — a node the CLIENT script
  // rewrites. `language-switcher.js` reads `localStorage['sovrium_language']`
  // on boot and repaints the document from it: `updatePageMetadata()` sets
  // `document.documentElement.lang` and `document.title`, and
  // `updateTranslations()` re-resolves every node carrying a translation
  // attribute. So the page a reader SEES can be French while the document the
  // server sent was English, and every assertion made through `page.locator`
  // passes either way.
  //
  // That gap is the whole subject of these three criteria, and it is why each one
  // reads the response BODY through `page.request.get(...)` rather than a locator.
  // A locator-based version of any of them would prove nothing.
  //
  // `page.request` shares the browsing context's cookie jar, so it carries the
  // session and any preference the switcher persisted. No header is passed to
  // it, deliberately: a custom header on `page.request` drops the session.
  //
  // ─── WHAT MUST NOT CHANGE: THE `/{lang}/` NAVIGATION BRANCH ───────────────
  //
  // `language-switcher.js` is SHARED with a public website, whose pages live under
  // `/{lang}/` and which relies on `selectLanguage()` NAVIGATING to the sibling
  // locale path. That branch is entered first and returns, so a server-readable
  // preference is additive to it rather than a replacement: the reload that makes
  // an UNPREFIXED page re-render server-side is reachable only on an unprefixed
  // path.
  //
  // That guarantee is held by `APP-LANGUAGES-028`
  // (`specs/internationalization/language-url-routing.spec.ts`) drives the switcher
  // on a `/{lang}/`-routed app and asserts it navigates between language
  // subdirectories. It is named here rather than duplicated — a second copy of it
  // would be a spec that cannot fail for a new reason. `-056` below covers the
  // other half of that seam: the URL prefix still OUTRANKS the persisted
  // preference, so a `/{lang}/` address means what it says even for an operator who
  // chose otherwise.
  // ============================================================================

  test(
    'APP-LANGUAGES-055: should persist the language choice where the SERVER can read it, so the next document is served translated',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual app whose one page PINS
      // `meta.lang` — the shape every console preset page has — and whose
      // heading is a `$t:` token, so the heading is resolved SERVER-SIDE and
      // the client script has no translation attribute to repaint it through.
      const persistingApp = {
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: { 'home.heading': 'Operator settings' },
            fr: { 'home.heading': 'Réglages opérateur' },
          },
        },
        components: [
          { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Settings', description: 'Operator settings page' },
            components: [
              { type: 'text', element: 'h1', content: '$t:home.heading' },
              { component: 'language-switcher' },
            ],
          },
        ],
      } as const
      await startServerWithSchema(persistingApp)
      await page.goto('/')

      // CONTROL, and the assertion that makes the rest non-vacuous: before any
      // choice is made the SERVER answers in English. Without this, an app that
      // had been French from the first byte would satisfy every THEN below.
      //
      // Read through `firstElementText` rather than as a substring: the `$t:`
      // heading carries a `data-translations` payload holding BOTH strings, so
      // a body-wide sweep for the French one is true before anyone has chosen
      // anything. The element's own text is the only thing that distinguishes
      // "the server resolved French" from "the server shipped the dictionary".
      const beforeChoice = await (await page.request.get('/')).text()
      expect(documentLang(beforeChoice)).toBe('en-US')
      expect(firstElementText(beforeChoice, 'h1')).toBe('Operator settings')

      // WHEN: the operator chooses Français
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()

      // THEN: `/` names the address that serves the chosen language rather than
      // serving it unprefixed. A remembered choice and a detected one are the
      // same kind of answer — "this reader wants French" — and detection already
      // redirects, so answering in place left this reader on a URL they could
      // not share, bookmark or be sent back to.
      //
      // The target is the SHORT CODE. `/{lang}/` routing validates its first
      // segment against `supported[].code`, so `/fr-FR/` is not an address this
      // app has — the attribute spelling decided in `APP-LANGUAGES-061` governs
      // `<html lang>`, never the path.
      const afterChoice = await page.request.get('/', { maxRedirects: 0 })
      expect(afterChoice.status()).toBe(302)
      expect(afterChoice.headers()['location']).toBe('/fr/')

      // AND: the document AT that address is the French one — the `lang`
      // attribute the server wrote, and the heading it resolved from the French
      // table.
      //
      // Both halves are needed. `lang` alone would pass on a renderer that set
      // the attribute and went on resolving `$t:` against the default table,
      // which is the failure mode an operator actually meets: a page that
      // claims to be French and reads English. And a 302 to a page that answers
      // English is a redirect that moved the reader and changed nothing.
      const landed = await (await page.request.get('/fr/')).text()
      expect(documentLang(landed)).toBe('fr-FR')
      expect(firstElementText(landed, 'h1')).toBe('Réglages opérateur')

      // AND: the pinned `meta.lang` did not win. `toBe` above already says so —
      // `en-US` is exactly what this page declares, and a resolver that kept
      // honouring it is the single most likely way for this criterion to
      // regress, so the equality is read as the assertion it is rather than
      // being restated as an absence a `hrefLang="en-US"` link would confuse.
    }
  )

  test(
    'APP-LANGUAGES-056: should rank a persisted preference above a pinned meta.lang and below an explicit /{lang}/ URL',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app routed under `/{lang}/`, whose unprefixed page pins
      // `meta.lang: 'en-US'` — so all three precedence inputs are in play at
      // once and the ordering between them is observable.
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: { 'home.heading': 'Dashboard' },
            fr: { 'home.heading': 'Tableau de bord' },
          },
        },
        components: [
          { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Dashboard', description: 'The operator dashboard' },
            components: [
              { type: 'text', element: 'h1', content: '$t:home.heading' },
              { component: 'language-switcher' },
            ],
          },
        ],
      })

      // WHEN: the operator persists Français
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()

      // THEN: the UNPREFIXED address names the FRENCH one — the preference
      // outranks the page's own `meta.lang` pin. The redirect target IS that
      // proof: this page pins `en-US`, so a preference entering BELOW
      // `meta.lang` would send the reader to `/en/`, or nowhere at all.
      //
      // The mounted console is the surface this clause was added for, and it is
      // deliberately NOT covered here: it registers no `/:lang/` route, so it
      // keeps rendering in place. `APP-LANGUAGES-057` reads that half.
      const unprefixed = await page.request.get('/', { maxRedirects: 0 })
      expect(unprefixed.status()).toBe(302)
      expect(unprefixed.headers()['location']).toBe('/fr/')

      // AND: an explicit `/en/` address still wins. A URL locale is something
      // the visitor asked for by address — a shared link, a crawler, an
      // `hreflang` target — and it must not be silently rewritten by whatever
      // this particular browser happens to remember.
      //
      // ─── ONE SPELLING ON EVERY PATH ────────────────────────────────────────
      //
      // The prefixed pair reads `en-US` / `fr-FR`, the same spelling the
      // unprefixed preference above answers in. Both are `supported[].locale`,
      // and there is now no path on which the two disagree — `APP-LANGUAGES-061`
      // (`language-url-routing.spec.ts`) states that rule once and proves the
      // `?? code` half of it.
      //
      // The criterion here is the PRECEDENCE, and it is untouched by the
      // spelling: the URL still decides, in both directions. The spelling is
      // asserted alongside it because this test is one of the few places where
      // a prefixed and an unprefixed answer are read in the same render — so it
      // is where a regression that re-split them would show first.
      const prefixedEnglish = await (await page.request.get('/en/')).text()
      expect(documentLang(prefixedEnglish)).toBe('en-US')
      expect(firstElementText(prefixedEnglish, 'h1')).toBe('Dashboard')

      // AND: the prefix wins in BOTH directions, which is what proves the rule
      // is a precedence rather than a coincidence of this preference being
      // French. `/fr/` is served French to a browser that just asked for it,
      // and the persisted value is not consulted to contradict it.
      const prefixedFrench = await (await page.request.get('/fr/')).text()
      expect(documentLang(prefixedFrench)).toBe('fr-FR')
      expect(firstElementText(prefixedFrench, 'h1')).toBe('Tableau de bord')

      // AND: the preference survived being overruled. A resolver that let the
      // `/en/` request overwrite the stored value would pass every assertion
      // above and quietly reset the operator's choice on any shared link — and
      // `/` would then answer 200, or redirect to `/en/`.
      const unprefixedAgain = await page.request.get('/', { maxRedirects: 0 })
      expect(unprefixedAgain.status()).toBe(302)
      expect(unprefixedAgain.headers()['location']).toBe('/fr/')
    }
  )

  test(
    'APP-LANGUAGES-057: should resolve a MOUNTED surface from the persisted preference, clamped to the languages that surface declares',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an auth-enabled operator app — so the embedded console mounts at
      // `/_admin` (ADR-021) — declaring English, Spanish AND French. The
      // console's own are English and French. Spanish is the code only ONE of
      // the two declares, and that asymmetry is what lets a single boot observe
      // the clamp.
      //
      // French has to be declared HERE too, and that is a constraint rather than a
      // preference: the console's language is an ACCOUNT column, and
      // `/api/auth/update-user` refuses a value the HOST app does not declare
      // (`APP-LANGUAGES-059`). So the mirror-image clamp — a language the console
      // declares and the operator's app does not — is unreachable through any
      // gesture, because it is enforced at the write door instead of on the read.
      // That is the stronger of the two places for it: a row never comes to hold a
      // value the app could not honour, so nothing undeclared is published verbatim
      // by an account export or carried across a restore.
      //
      // `detectBrowser: false` because this app declares French and the browser
      // context inherits the DEVELOPER MACHINE's OS locale — `specs/fixtures.ts`
      // says so where it builds the context. Left on, the English control below
      // would be a fact about whose laptop ran the suite.
      const ADMIN = {
        email: 'console-admin@example.com',
        password: 'AdminPass123!',
        name: 'Console Admin',
      }
      await startServerWithSchema(
        {
          name: 'mounted-language-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            detectBrowser: false,
            translations: {
              en: { 'home.heading': 'Customer portal' },
              es: { 'home.heading': 'Portal de clientes' },
              fr: { 'home.heading': 'Portail client' },
            },
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Portal', description: 'The customer portal' },
              components: [
                { type: 'text', element: 'h1', content: '$t:home.heading' },
                { component: 'language-switcher' },
              ],
            },
          ],
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // CONTROL: the console is English before any choice, from the server.
      const consoleBefore = await (await page.request.get('/_admin')).text()
      expect(documentLang(consoleBefore)).toBe('en-US')

      // ─── THE CLAMP FIRST, AND THE ORDER IS LOAD-BEARING ───────────────────
      //
      // Spanish is chosen before French because the two choices are remembered
      // in different places and one outranks the other. Spanish is remembered by
      // this BROWSER, French by the ACCOUNT, and the account wins
      // (`APP-LANGUAGES-058`) — so a Spanish click made after the save would be
      // overruled on both surfaces and the clamp would be unobservable. Told in
      // the other order this test would pass against a mount that ignored the
      // preference entirely.
      //
      // WHEN: the operator chooses Español on their own app's surface
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-es-ES"]').click()

      // THEN: their own app follows — at the address the choice NAMES. `/` never
      // composes a non-default remembered language in place; it answers `302` to
      // that language's own address (`APP-LANGUAGES-055`), and the `page.request`
      // fixture does not follow redirects. Asserting the hop before reading the
      // document is what keeps this step measuring the preference rather than an
      // empty redirect body.
      const namedBySpanish = await page.request.get('/')
      expect(namedBySpanish.status()).toBe(302)
      expect(namedBySpanish.headers()['location']).toBe('/es/')
      const operatorUnderSpanish = await (await page.request.get('/es/')).text()
      expect(documentLang(operatorUnderSpanish)).toBe('es-ES')
      expect(firstElementText(operatorUnderSpanish, 'h1')).toBe('Portal de clientes')

      // AND — THE CLAMP, and the generalisation of `ADMIN-DESIGN-SYSTEM-064`:
      // the console does not declare Spanish, so it stays on ITS OWN default
      // rather than rendering a language it has no table for. A mount that
      // echoed the remembered code unchecked would serve `lang="es-ES"` over
      // English strings — the precise failure `-064` pins for the operator's
      // TRANSLATION TABLE, met here through the preference.
      const consoleUnderSpanish = await (await page.request.get('/_admin')).text()
      expect(documentLang(consoleUnderSpanish)).toBe('en-US')

      // WHEN: the operator chooses Français for the console. The gesture is a SAVE
      // on their own profile — the setting's only home, and a save rather than a
      // click because its row is an ordinary endpoint form: choosing an option tells
      // the server nothing until it is submitted. `saveConsoleLanguage` owns that
      // gesture for every spec that needs it and returns once the reload it performs
      // has landed, which is what makes the reads below a settled server rather than
      // a race with an in-flight POST.
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')

      // THEN: the mounted surface is SERVED in French. `renderMountedSurface`
      // resolves the preference against the MOUNTED app's own
      // `languages.supported` and threads the result into `renderPage` as
      // `urlLanguage` — which is the rank it needs rather than a claim that a
      // URL said anything: every preset page pins `meta.lang`, and a preference
      // entering below that pin would be inert on the one surface it is for.
      const consoleAfter = await (await page.request.get('/_admin')).text()
      expect(documentLang(consoleAfter)).toBe('fr-FR')

      // AND: the operator's OWN app follows too — the same clamp read from the
      // other side. The preference belongs to the ACCOUNT rather than to the
      // console, and this app declares French, so it is resolved and honoured
      // here as well. An implementation that scoped the column to the mount
      // would satisfy every assertion above and leave the operator's own pages
      // on the Spanish this browser still remembers.
      // The account now says French while this browser still remembers Spanish,
      // so the address `/` names is the account's — which is the rank of
      // `APP-LANGUAGES-058` read through the redirect.
      const namedByFrench = await page.request.get('/')
      expect(namedByFrench.status()).toBe(302)
      expect(namedByFrench.headers()['location']).toBe('/fr/')
      const operatorUnderFrench = await (await page.request.get('/fr/')).text()
      expect(documentLang(operatorUnderFrench)).toBe('fr-FR')
      expect(firstElementText(operatorUnderFrench, 'h1')).toBe('Portail client')
    }
  )

  // ==========================================================================
  // THE SIGNED-IN OPERATOR'S OWN LANGUAGE (-058 .. -060)
  //
  // The console's language is a PER-USER setting saved server-side, not a
  // per-browser one. `-055 .. -057` above cover the PERSISTED preference, whose
  // store is the `sovrium_language` cookie: it is a property of this browser, so
  // the same operator on a second machine meets the default again. These three
  // cover the preference that belongs to the ACCOUNT.
  //
  // The store is a nullable `language` column on `auth.user`, declared through
  // Better Auth's `user.additionalFields` — engine-owned, so no `AppSchema`
  // property is added and no app has to opt in. It enters the SAME `urlLanguage`
  // rank the cookie already enters, one rung above it: an address a visitor
  // typed outranks a setting they saved months ago, and a setting they saved
  // outranks whatever this particular browser remembers.
  //
  // ==========================================================================

  test(
    'APP-LANGUAGES-058: a signed-in operator’s saved language outranks the cookie, travels with the account, and still yields to a /:lang/ prefix',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, signIn, createAuthenticatedUser }) => {
      // GIVEN: an auth-enabled app declaring three languages, so the cookie and
      // the account can disagree and be told apart. Two would let an
      // implementation that simply echoed whichever store it read last pass.
      const ADMIN = {
        email: 'account-language-admin@example.com',
        password: 'AdminPass123!',
        name: 'Account Language Admin',
      }
      await startServerWithSchema(
        {
          name: 'account-language-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr' },
            ],
            translations: {
              en: { 'home.heading': 'Your account' },
              fr: { 'home.heading': 'Votre compte' },
              es: { 'home.heading': 'Tu cuenta' },
            },
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Account', description: 'The account page' },
              components: [
                { type: 'text', element: 'h1', content: '$t:home.heading' },
                { component: 'language-switcher' },
              ],
            },
          ],
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // CONTROL: English before anything is chosen, so every assertion below
      // reports a change rather than a starting state.
      expect(documentLang(await (await page.request.get('/')).text())).toBe('en-US')

      // AND: this browser remembers Español — the cookie store `-055` covers.
      // `/` now names that language's address rather than serving it in place.
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-es-ES"]').click()
      const cookieOnly = await page.request.get('/', { maxRedirects: 0 })
      expect(cookieOnly.status()).toBe(302)
      expect(cookieOnly.headers()['location']).toBe('/es/')

      // WHEN: the operator saves French ON THEIR ACCOUNT
      const saved = await page.request.post('/api/auth/update-user', { data: { language: 'fr' } })
      expect(saved.status()).toBe(200)

      // THEN — THE RANK. The account wins over the cookie that still says Español:
      // `/` names `/fr/`, not `/es/`. This is the assertion that fails on an
      // implementation storing the account value and reading the cookie first — and
      // the redirect target is what makes the two stores distinguishable in one
      // read.
      const served = await page.request.get('/', { maxRedirects: 0 })
      expect(served.status()).toBe(302)
      expect(served.headers()['location']).toBe('/fr/')

      // AND: the document at that address is the French one.
      const landed = await (await page.request.get('/fr/')).text()
      expect(documentLang(landed)).toBe('fr-FR')
      expect(firstElementText(landed, 'h1')).toBe('Votre compte')

      // AND — THE CEILING. An explicit `/:lang/` address still outranks it. An
      // account preference that overrode the URL would make every link anyone ever
      // shared render in the reader's own language — what `-034` rules out for a
      // pinned page.
      const prefixed = await (await page.request.get('/en/')).text()
      expect(documentLang(prefixed)).toBe('en-US')
      expect(firstElementText(prefixed, 'h1')).toBe('Your account')

      // AND — THE SCOPE. A second operator on the same instance is unaffected.
      // An implementation keeping the choice in a process global, or writing it
      // to the app's own `languages.default`, satisfies everything above and
      // turns one operator's preference into everybody's.
      await createAuthenticatedUser({
        email: 'other-operator@example.com',
        password: 'OtherPass123!',
        name: 'Other Operator',
      })

      // THE FIRST ASSERTION IS THE CRITERION: the second operator does not
      // inherit the FIRST one's saved language.
      //
      // This browser's cookie does not say Español: saving French on the first
      // account ALSO wrote `sovrium_language=fr` here (ADMIN-DASHBOARD- PROFILE-034
      // — a page composed without the session on the same device must agree with the
      // account). So the cookie alone cannot tell "the second operator inherited the
      // first one's account" apart from "the second operator reads this browser's
      // cookie": both say French.
      //
      // To separate the two, this browser is given a cookie the first account
      // never held — Español. A reader honouring their OWN preference (this
      // cookie, the only one the second operator legitimately has) is sent to
      // `/es/`; a leaked account preference outranks the cookie and sends them
      // to `/fr/`. Written as the POSITIVE redirect target, because against a
      // 302 a bare `not.toBe('fr-FR')` over the body reads an EMPTY document and
      // passes without the server having been asked anything.
      //
      // Set at the origin's root, the path the server writes it at: a cookie
      // scoped to the page's current `/es/` address would never reach `/`.
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'es', url: new URL('/', page.url()).href }])
      const ownCookie = await page.request.get('/', { maxRedirects: 0 })
      expect(ownCookie.status()).toBe(302)
      expect(ownCookie.headers()['location']).toBe('/es/')

      // AND: with no cookie at all, the second operator reads the app default
      // in place. A leaked account preference would still answer 302 → /fr/
      // here, so the status is asserted before the body is read.
      await page.context().clearCookies({ name: 'sovrium_language' })
      const noCookie = await page.request.get('/', { maxRedirects: 0 })
      expect(noCookie.status()).toBe(200)

      const forOther = await (await page.request.get('/')).text()
      expect(documentLang(forOther)).toBe('en-US')
      expect(firstElementText(forOther, 'h1')).toBe('Your account')
    }
  )

  test(
    'APP-LANGUAGES-059: a language the app does not declare is refused at the write door, not stored and ignored later',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring English and French, and nothing else
      const ADMIN = {
        email: 'clamp-admin@example.com',
        password: 'AdminPass123!',
        name: 'Clamp Admin',
      }
      await startServerWithSchema(
        {
          name: 'account-language-clamp-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            translations: {
              en: { 'home.heading': 'Your account' },
              fr: { 'home.heading': 'Votre compte' },
            },
          },
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Account', description: 'The account page' },
              components: [{ type: 'text', element: 'h1', content: '$t:home.heading' }],
            },
          ],
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: a language the app never declared is written
      const refused = await page.request.post('/api/auth/update-user', { data: { language: 'de' } })

      // THEN: the door refuses it. Better Auth stores any string it is handed,
      // so the guard on the write is the ONLY place a bad value can be stopped
      // before it reaches the row — the pattern `avatar-url-guard.ts` settled
      // for the same reason. Clamping only on read leaves the row carrying a
      // value the app cannot honour, which is what an export then publishes.
      expect(refused.status()).toBe(400)

      // AND: nothing changed. A door that answered 400 and wrote anyway would
      // satisfy the line above. `/` still answers 200 here, and that is the
      // criterion rather than an accident of the harness: with nothing stored
      // there is no preference to name an address, so there is nothing to
      // redirect to.
      const afterRefusal = await page.request.get('/', { maxRedirects: 0 })
      expect(afterRefusal.status()).toBe(200)
      expect(documentLang(await afterRefusal.text())).toBe('en-US')

      // CONTROL — and the half that makes the refusal mean something. A door
      // that 400s on EVERY language passes every assertion above while making
      // the feature unusable. Once a declared language IS accepted, `/` names
      // its address, which is the same signal the refusal above is the absence
      // of.
      const accepted = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr' },
      })
      expect(accepted.status()).toBe(200)
      const afterAcceptance = await page.request.get('/', { maxRedirects: 0 })
      expect(afterAcceptance.status()).toBe(302)
      expect(afterAcceptance.headers()['location']).toBe('/fr/')

      const landed = await (await page.request.get('/fr/')).text()
      expect(documentLang(landed)).toBe('fr-FR')
      expect(firstElementText(landed, 'h1')).toBe('Votre compte')
    }
  )

  test(
    'APP-LANGUAGES-060: a language saved on the account is served on the next page even when the browser remembers nothing',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a bilingual app with an operator account
      const ADMIN = {
        email: 'account-store-admin@example.com',
        password: 'AdminPass123!',
        name: 'Account Store Admin',
      }
      await startServerWithSchema(
        {
          name: 'account-language-store-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            translations: {
              en: { 'home.heading': 'Your account' },
              fr: { 'home.heading': 'Votre compte' },
            },
          },
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Account', description: 'The account page' },
              components: [{ type: 'text', element: 'h1', content: '$t:home.heading' }],
            },
          ],
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: French is saved on the account, and the browser keeps no cookie
      await page.request.post('/api/auth/update-user', { data: { language: 'fr' } })
      await page.context().clearCookies({ name: 'sovrium_language' })

      // THEN: the bare address names the French one, from the account alone
      const served = await page.request.get('/', { maxRedirects: 0 })
      expect(served.status()).toBe(302)
      expect(served.headers()['location']).toBe('/fr/')

      // AND: the French document is served there
      const prefixed = await (await page.request.get('/fr/')).text()
      expect(documentLang(prefixed)).toBe('fr-FR')
      expect(firstElementText(prefixed, 'h1')).toBe('Votre compte')
    }
  )

  test(
    'APP-LANGUAGES-064: choosing a language on an unprefixed page recomposes the document server-side',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the shape every unprefixed surface has — one page, a `$t:`
      //        heading, and the switcher (the same app `APP-LANGUAGES-055`
      //        uses, which is where the SERVER half of this is already pinned).
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
          translations: {
            en: { 'home.heading': 'Operator settings' },
            fr: { 'home.heading': 'Réglages opérateur' },
          },
        },
        components: [
          { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Settings' },
            components: [
              { type: 'text' as const, element: 'h1' as const, content: '$t:home.heading' },
              { component: 'language-switcher' },
            ],
          },
        ],
      })

      await page.goto('/')

      // A marker on the CURRENT document. This is the oracle, and it is the reason
      // this test does not assert on translated copy: an in-place repaint would
      // produce French copy too, so a text assertion says nothing about whether the
      // server was consulted. A value on `window` cannot survive a document being
      // replaced, and cannot be faked by a repaint.
      await page.evaluate(() => {
        ;(window as unknown as Record<string, unknown>)['__sovriumSameDocument'] = true
      })

      // WHEN: the reader picks Français on a page with NO `/{lang}/` prefix
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()

      // THEN: the document was composed again. Anything the server resolved and
      //       the client cannot repaint — an island's serialized label, a nav
      //       row, an `aria-label` — otherwise stays in the language the page
      //       was first composed in, for good, on the one surface where the
      //       reader has just said which language they want.
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as Record<string, unknown>)['__sovriumSameDocument']
          )
        )
        .toBeUndefined()

      // AND: what came back is French. A reload that dropped the preference
      //      would satisfy the oracle above and serve English — the two
      //      assertions are only meaningful together.
      await expect(page.getByRole('heading', { name: 'Réglages opérateur' })).toBeVisible()
    }
  )

  test(
    'APP-LANGUAGES-065: a /{lang}/ address outranks a remembered choice in the browser too',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app routed under `/{lang}/`, and a browser that remembers
      //        French from an earlier visit.
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
          translations: {
            en: { 'about.title': 'About our team' },
            fr: { 'about.title': 'À propos de notre équipe' },
          },
        },
        components: [
          { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
        ],
        pages: [
          {
            name: 'about',
            path: '/about',
            meta: { title: '$t:about.title' },
            components: [
              { type: 'text' as const, element: 'h1' as const, content: '$t:about.title' },
              { component: 'language-switcher' },
            ],
          },
        ],
      })

      // A remembered French choice, written the way the switcher writes it.
      await page.goto('/')
      await page.evaluate(() => localStorage.setItem('sovrium_language', 'fr'))

      // WHEN: an explicit ENGLISH address is opened
      await page.goto('/en/about')

      // THEN: it stays English after hydration. The server composes English — the
      //       URL says so — and the client's own boot chain must not overrule it
      //       with the remembered choice.
      //
      //       The server holds the same precedence (APP-LANGUAGES-056): an address a
      //       visitor typed, or was linked to, or that a crawler followed, outranks
      //       what this one browser happens to remember. The client has to reach the
      //       same answer, or a shared `/en/` link renders French for anyone who
      //       ever picked French here. The `lang` attribute is asserted FIRST
      //       because it names the failure: the client rewrites it from
      //       `supported[].locale` as part of the same repaint, so `Received:
      //       "fr-FR"` says which side overruled which. The heading is the same fact
      //       in the copy.
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
      await expect(page.getByRole('heading', { name: 'About our team' })).toBeVisible()
    }
  )

  // ==========================================================================
  // THE ACCOUNT'S LANGUAGE ON THE PAGES NOBODY DECLARED, AND AT THE WRITE DOOR
  //
  // `-058` holds that a saved account language outranks the browser, on `/`
  // alone. A path that matches no page is answered by the catch-all, whose
  // not-found page follows the same rank (`-070`).
  //
  // `-059` holds that the write door refuses a language the app does not
  // declare. "The app" is the host AND the console mounted on it, which declares
  // French of its own: on an English-only host an operator may save the language
  // the console they are reading offers (`-071`).
  // ==========================================================================

  test.describe('with an English browser locale', () => {
    // Pinned rather than inherited: the criterion is "the account beats the
    // browser", so the browser has to say something the account can beat.
    // Set on the CONTEXT, never as a request header — any header on
    // `page.request` drops the session cookie and would turn the signed-in
    // read below into an anonymous one.
    test.use({ locale: 'en-US' })

    test(
      'APP-LANGUAGES-070: a page that does not exist is answered in the account’s language, not the browser’s',
      { tag: ['@spec', '@domain:i18n'] },
      async ({ page, startServerWithSchema, signIn }) => {
        // GIVEN: an app declaring English and French whose not-found page is a
        // page of its own, with a translated heading and no pinned `meta.lang`
        const ADMIN = {
          email: 'not-found-language-admin@example.com',
          password: 'AdminPass123!',
          name: 'Not Found Language Admin',
        }
        await startServerWithSchema(
          {
            name: 'account-language-not-found-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
              translations: {
                en: { 'home.heading': 'Your account', 'notFound.heading': 'Page not found' },
                fr: { 'home.heading': 'Votre compte', 'notFound.heading': 'Page introuvable' },
              },
            },
            pages: [
              {
                id: '1',
                name: 'home',
                path: '/',
                meta: { lang: 'en-US', title: 'Account', description: 'The account page' },
                components: [{ type: 'text', element: 'h1', content: '$t:home.heading' }],
              },
              {
                id: '2',
                name: 'not-found',
                path: '/404',
                components: [{ type: 'text', element: 'h1', content: '$t:notFound.heading' }],
              },
            ],
            tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
          },
          { adminBootstrap: ADMIN }
        )

        // CONTROL 1 — anonymous, the browser's own language: English. This is
        // the reading the account is about to overrule, so it must be English
        // for the overruling to be visible at all.
        const anonymous = await page.request.get('/no-such-page', { maxRedirects: 0 })
        expect(anonymous.status()).toBe(404)
        const anonymousHtml = await anonymous.text()
        expect(firstElementText(anonymousHtml, 'h1')).toBe('Page not found')

        // CONTROL 2 — the not-found page CAN be French. Anonymous, so a request
        // header costs no session here. Without this, an English answer below
        // would be explained by a page that never translated rather than by a
        // preference that was never consulted.
        const frenchBrowser = await page.request.get('/no-such-page', {
          maxRedirects: 0,
          headers: { 'Accept-Language': 'fr' },
        })
        expect(frenchBrowser.status()).toBe(404)
        const frenchHtml = await frenchBrowser.text()
        expect(documentLang(frenchHtml)).toBe('fr-FR')
        expect(firstElementText(frenchHtml, 'h1')).toBe('Page introuvable')

        // AND: an operator signs in and saves French on the account
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const saved = await page.request.post('/api/auth/update-user', {
          data: { language: 'fr' },
        })
        expect(saved.status()).toBe(200)

        // CONTROL 3 — the preference is live on the declared pages (`-058`): `/` names
        // the French address. So what follows reads the not-found page alone, not a
        // preference that did not save.
        const home = await page.request.get('/', { maxRedirects: 0 })
        expect(home.status()).toBe(302)
        expect(home.headers()['location']).toBe('/fr/')

        // WHEN: that operator, whose browser still says English, asks for a
        // page that does not exist
        const missing = await page.request.get('/no-such-page', { maxRedirects: 0 })

        // THEN: it is still a 404 — the preference names no address for a page
        // that is not there — composed in the ACCOUNT's language
        expect(missing.status()).toBe(404)
        const missingHtml = await missing.text()
        expect(documentLang(missingHtml)).toBe('fr-FR')
        expect(firstElementText(missingHtml, 'h1')).toBe('Page introuvable')
      }
    )
  })

  test(
    'APP-LANGUAGES-071: an admin may save the console’s French as their language on a host that declares only English',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a host that declares English and nothing else, with the operator
      // console mounted as it is by default. The console declares English AND
      // French of its own.
      const ADMIN = {
        email: 'single-language-host-admin@example.com',
        password: 'AdminPass123!',
        name: 'Single Language Host Admin',
      }
      await startServerWithSchema(
        {
          name: 'single-language-host-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          },
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'The home page' },
              components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
            },
          ],
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // CONTROL 1: the door still refuses a language NEITHER declares. A door
      // opened to any value would pass the criterion below; this is the half
      // that keeps `-059` true.
      expect(
        (await page.request.post('/api/auth/update-user', { data: { language: 'de-DE' } })).status()
      ).toBe(400)

      // CONTROL 2: the console is served in English before anything is saved,
      // so the French reading at the end reports a change.
      expect(documentLang(await (await page.request.get('/_admin')).text())).toBe('en-US')

      // WHEN: the admin saves the console's French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })

      // THEN: the door accepts it — a language the mounted console declares is
      // a language this operator can be served
      expect(saved.status()).toBe(200)

      // AND: the console honours it
      expect(documentLang(await (await page.request.get('/_admin')).text())).toBe('fr-FR')

      // AND: the host, which cannot honour French, keeps serving English — the
      // stored value is clamped on the host's own read, not imposed on it
      const host = await page.request.get('/', { maxRedirects: 0 })
      expect(host.status()).toBe(200)
      expect(documentLang(await host.text())).toBe('en-US')
    }
  )

  test(
    'APP-LANGUAGES-095: signing out expires the remembered-language cookie, so the next page on that browser is served in the default language',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: a library's member portal in English and French that remembers the choice,
      // and Hugo, who chose French on the shared front-desk computer and signed in
      await startServerWithSchema({
        name: 'mediatheque-portal',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: { 'home.heading': 'Your loans' },
            fr: { 'home.heading': 'Vos emprunts' },
          },
        },
        components: [
          { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Loans', description: 'Your current loans' },
            components: [
              { type: 'text', element: 'h1', content: '$t:home.heading' },
              { component: 'language-switcher' },
            ],
          },
        ],
      })
      await page.goto('/')
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()
      const remembered = await page.context().cookies()
      expect(remembered.find((cookie) => cookie.name === 'sovrium_language')?.value).toBe('fr')
      await signUp({
        email: 'hugo.lambert@example.com',
        password: 'Glycine-Pont-81!',
        name: 'Hugo Lambert',
      })

      // WHEN: Hugo signs out
      const signedOut = await page.request.post('/api/auth/sign-out')
      expect(signedOut.status()).toBe(200)

      // THEN: the sign-out answer expires the remembered-language cookie
      const expiresLanguage = signedOut
        .headersArray()
        .filter((header) => header.name.toLowerCase() === 'set-cookie')
        .some(
          (header) =>
            header.value.startsWith('sovrium_language=') &&
            /max-age=0|expires=thu, 01 jan 1970/i.test(header.value)
        )
      expect(expiresLanguage).toBe(true)
      const left = await page.context().cookies()
      expect(left.find((cookie) => cookie.name === 'sovrium_language')).toBeUndefined()

      // THEN: the next page served to that browser is the default language, in place
      const next = await page.request.get('/', { maxRedirects: 0 })
      expect(next.status()).toBe(200)
      const html = await next.text()
      expect(documentLang(html)).toBe('en-US')
      expect(firstElementText(html, 'h1')).toBe('Your loans')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) ONE OPTIMIZED test verifying components work together
  // efficiently See the individual @spec tests for exhaustive criteria Note: Tests requiring
  // browser locale changes (004, 005, 010, 026) are covered by @spec only
  // ============================================================================

  test(
    'US-I18N-MULTI-LANGUAGE-APPS-REGRESSION: user can complete full languages workflow',
    { tag: ['@regression', '@domain:i18n'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      test.setTimeout(240_000) // Extended timeout: many server boots across its stories

      /**
       * Boot a step's own app, and forget any language chosen against the
       * PREVIOUS one.
       *
       * Every step here swaps the whole app, and a preference expressed against a
       * different config must not carry into the next. `localStorage` does not
       * carry: each boot binds a new port, so each step runs on a new ORIGIN with an
       * empty store. The server-readable cookie (APP-LANGUAGES-055) is host-scoped
       * and ignores the port, so it outlives a server swap — and the steps below
       * open with a control that asserts the DEFAULT language.
       *
       * Resetting at the boot rather than per assertion keeps that isolation one
       * fact in one place instead of a reset remembered at twenty call sites.
       */
      const bootApp = async (
        schema: Parameters<typeof startServerWithSchema>[0]
      ): Promise<void> => {
        await startServerWithSchema(schema)
        await page.context().clearCookies({ name: 'sovrium_language' })
      }

      // Server 1: Step 001 — single EN, toHaveCount(1) — isolated
      await test.step('APP-LANGUAGES-001: Uses English as the only available language', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [{ name: 'Home', path: '/', components: [{ component: 'language-switcher' }] }],
        })
        await page.goto('/')
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
        await expect(page.locator('[data-testid="language-option"]')).toHaveCount(1)
      })

      // Server 2: Steps 002+007+029 — EN+FR+ES superset
      // Step 002: toHaveCount(3) requires exactly 3 options, so must be first assertion
      await test.step('APP-LANGUAGES-002: Switches between all three languages', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr' },
            ],
            translations: {
              en: {
                'visit.title': 'Plan your visit',
                'visit.steps': 'Before you come.\n\n- Book a slot\n- Bring your ticket',
              },
              fr: {
                'visit.title': 'Préparer votre visite',
                'visit.steps': 'Avant de venir.\n\n- Réservez un créneau\n- Apportez votre billet',
              },
            },
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [{ component: 'language-switcher' }],
            },
            {
              name: 'visit',
              path: '/visit',
              meta: { title: 'Visit', description: 'Plan your visit' },
              components: [
                { component: 'language-switcher' },
                { type: 'text', element: 'h1', content: '$t:visit.title' },
                {
                  type: 'text',
                  content: '$t:visit.steps',
                  props: { id: 'steps', format: 'markdown' },
                },
              ],
            },
          ],
        })
        await page.goto('/')
        await page.locator('[data-testid="language-switcher"]').click()
        await expect(page.locator('[data-testid="language-option"]')).toHaveCount(3)
        await page.locator('[data-testid="language-option-fr-FR"]').click()
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('Français')
      })

      await test.step('APP-LANGUAGES-007: persistSelection is refused, the choice being always remembered', async () => {
        await expectValidateRefuses(
          {
            name: 'museum-guide',
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
              persistSelection: false,
            },
            pages: [{ name: 'home', path: '/', components: [] }],
          },
          ['`persistSelection` has been removed', 'always remembered']
        )
      })

      await test.step('APP-LANGUAGES-100: A choice on an unprefixed page composes it in place, and the next visit opens in it', async () => {
        await forgetLanguagePreference(page)
        await page.goto('/visit')
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-fr-FR"]').click()
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
        await expect(page).toHaveURL(/\/visit$/)
        await expect(page.getByRole('heading', { name: 'Préparer votre visite' })).toBeVisible()
        await expect(page.locator('#steps li')).toHaveText([
          'Réservez un créneau',
          'Apportez votre billet',
        ])
        const cookies = await page.context().cookies()
        expect(cookies.map((cookie) => cookie.name)).toContain('sovrium_language')
        await page.goto('/visit')
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
        await forgetLanguagePreference(page)
      })

      await test.step('APP-LANGUAGES-029: Returns 404 for invalid language subdirectory', async () => {
        const response = await page.goto('/de/')
        expect(response?.status()).toBe(404)
      })

      // Server 3: Steps 013+003+006+018 — EN+FR, fallback:en
      // merged translations, language-switcher + div>span children + button $t:common.save
      await test.step('APP-LANGUAGES-013: Automatically uses default as fallback', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            fallback: 'en',
            translations: {
              en: { welcome: 'Welcome', goodbye: 'Goodbye', 'common.save': 'Save' },
              fr: { welcome: 'Bienvenue', 'common.save': 'Enregistrer' },
            },
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                { component: 'language-switcher' },
                {
                  type: 'container',
                  children: [
                    {
                      type: 'text',
                      element: 'span',
                      props: { 'data-testid': 'welcome-text' },
                      children: ['$t:welcome'],
                    },
                    {
                      type: 'text',
                      element: 'span',
                      props: { 'data-testid': 'goodbye-text' },
                      children: ['$t:goodbye'],
                    },
                  ],
                },
                {
                  type: 'button',
                  children: ['$t:common.save'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-fr-FR"]').click()
        // Polled rather than read once: an unprefixed selection recomposes the
        // document server-side (APP-LANGUAGES-064), so a bare `evaluate` here races
        // that navigation and reads `window` on whichever document happens to be
        // current. The neighbouring steps need not, because they assert through
        // locators, which retry across a navigation on their own; this is the one step
        // reading `window`.
        await expect.poll(() => page.evaluate(() => window.APP_LANGUAGES?.fallback)).toBe('en')
      })

      await test.step('APP-LANGUAGES-003: Displays English fallback text', async () => {
        await forgetLanguagePreference(page)
        await page.goto('/')
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-fr-FR"]').click()
        await expect(page.locator('[data-testid="welcome-text"]')).toHaveText('Bienvenue')
        await expect(page.locator('[data-testid="goodbye-text"]')).toHaveText('Goodbye')
      })

      await test.step('APP-LANGUAGES-006: Remembers choice in localStorage', async () => {
        await forgetLanguagePreference(page)
        await page.goto('/')
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-fr-FR"]').click()
        const storedLanguage = await page.evaluate(() => localStorage.getItem('sovrium_language'))
        expect(storedLanguage).toBe('fr')
        await page.reload()
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('Français')
      })

      await test.step('APP-LANGUAGES-018: Translates button text via $t: token', async () => {
        await forgetLanguagePreference(page)
        await page.goto('/')
        await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-fr-FR"]').click()
        await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeVisible()
      })

      // Server 4: Steps 008+015 — EN+AR, theme with spacing+colors, language-switcher
      await test.step('APP-LANGUAGES-008: Flips between LTR and RTL direction', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl' },
            ],
          },
          design: { spacing: { sm: '8px', md: '16px' }, colors: { primary: '#007bff' } },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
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
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-ar-SA"]').click()
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('العربية')
      })

      await test.step('APP-LANGUAGES-015: Applies theme and switches RTL/LTR', async () => {
        await forgetLanguagePreference(page)
        await page.goto('/')
        await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-ar-SA"]').click()
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
      })

      // Server 5: Step 009 — 6 languages with flags, toHaveCount(6) — isolated
      await test.step('APP-LANGUAGES-009: Displays all languages with native labels and flags', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr', flag: '🇺🇸' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr', flag: '🇫🇷' },
              { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr', flag: '🇪🇸' },
              { code: 'ar', locale: 'ar-SA', label: 'العربية', direction: 'rtl', flag: '🇸🇦' },
              { code: 'zh', locale: 'zh-CN', label: '中文', direction: 'ltr', flag: '🇨🇳' },
              { code: 'ja', locale: 'ja-JP', label: '日本語', direction: 'ltr', flag: '🇯🇵' },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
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
        await expect(page.locator('[data-testid="language-option"]')).toHaveCount(6)
        await expect(page.locator('[data-testid="language-option-en-US"]')).toContainText('English')
        await expect(page.locator('[data-testid="language-option-en-US"]')).toContainText('🇺🇸')
        await expect(page.locator('[data-testid="language-option-ar-SA"]')).toContainText('العربية')
        await expect(page.locator('[data-testid="language-option-zh-CN"]')).toContainText('中文')
      })

      // Steps 004+005: browser locale detection (requires fr-FR locale)
      await test.step('APP-LANGUAGES-004: Detect browser preferred language', async () => {
        // Note: This step validates detection config exists.
        // Full browser locale detection tested in @spec with test.use({ browserLocale: 'fr-FR' })
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            detectBrowser: true,
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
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
        // With default en browser locale, should show English
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
      })

      await test.step('APP-LANGUAGES-005: Use default language without auto-detection', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            detectBrowser: false,
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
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
        // With detectBrowser: false, should always use default 'en'
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
      })

      // Note: APP-LANGUAGES-010 requires browser locale - covered by @spec test only

      // Steps 011+012: validation errors — no server start needed
      await test.step('APP-LANGUAGES-011: Fails validation - default not in supported', async () => {
        const schemaPromise = startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              { code: 'es', locale: 'es-ES', label: 'Español', direction: 'ltr' },
            ],
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [],
            },
          ],
        })
        await expect(schemaPromise).rejects.toThrow(/default language must be in supported array/)
      })

      await test.step('APP-LANGUAGES-012: Fails validation - fallback not in supported', async () => {
        const schemaPromise = startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            fallback: 'de',
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [],
            },
          ],
        })
        await expect(schemaPromise).rejects.toThrow(/fallback language must be in supported array/)
      })

      // Server 6: Step 014 — default:'fr', EN+FR, fallback:'en', detectBrowser:false
      await test.step('APP-LANGUAGES-014: Shows English text when French translation missing', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'fr',
            supported: [
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            ],
            fallback: 'en',
            detectBrowser: false,
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Test', description: 'Test page' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('Français')
        const fallbackLanguage = await page.evaluate(() => (window as any).APP_LANGUAGES?.fallback)
        expect(fallbackLanguage).toBe('en')
      })

      // Server 7: Step 016 — EN+FR, meta i18n, content i18n
      await test.step('APP-LANGUAGES-016: Updates page metadata and content', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Home',
                description: 'Welcome',
                i18n: { fr: { title: 'Accueil', description: 'Bienvenue' } },
              },
              components: [
                { component: 'language-switcher' },
                {
                  type: 'text',
                  content: 'Hello',
                  i18n: { fr: { content: 'Bonjour' } },
                },
              ],
            },
          ],
        })
        await page.goto('/')
        await expect(page).toHaveTitle('Home')
        await expect(page.locator('text=Hello')).toBeVisible()
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-fr-FR"]').click()
        await expect(page).toHaveTitle('Accueil')
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
        await expect(page.locator('text=Bonjour')).toBeVisible()
      })

      // Server 8: Step 017 — EN+FR, $t: translations in meta.title
      await test.step('APP-LANGUAGES-017: Generates localized meta tags per language', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            translations: {
              en: {
                'meta.title': 'Premium Wireless Headphones | Shop Now',
                'meta.description': 'High-quality noise-cancelling headphones',
              },
              fr: {
                'meta.title': 'Casque Sans Fil Premium | Acheter Maintenant',
                'meta.description': 'Casque antibruit de haute qualité',
              },
            },
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              name: 'product',
              path: '/',
              meta: { title: '$t:meta.title', description: '$t:meta.description' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page).toHaveTitle('Premium Wireless Headphones | Shop Now')
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-fr-FR"]').click()
        await expect(page).toHaveTitle('Casque Sans Fil Premium | Acheter Maintenant')
      })

      // Server 9: Step 019 — EN+FR, fr missing 'common.cancel', fallback to EN
      await test.step('APP-LANGUAGES-019: Falls back to default language translation', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            fallback: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            translations: {
              en: { 'common.save': 'Save', 'common.cancel': 'Cancel' },
              fr: { 'common.save': 'Enregistrer' },
            },
          },
          pages: [
            {
              name: 'test',
              path: '/',
              meta: { lang: 'fr-FR', title: 'Test', description: 'Test page' },
              components: [
                { type: 'button', children: ['$t:common.save'] },
                { type: 'button', children: ['$t:common.cancel'] },
              ],
            },
          ],
        })
        await page.goto('/')
        const buttons = page.locator('button')
        await expect(buttons.nth(0)).toHaveText('Enregistrer')
        await expect(buttons.nth(1)).toHaveText('Cancel')
      })

      // Server 10: Step 020 — single EN, nested translation keys
      await test.step('APP-LANGUAGES-020: Organizes translations by feature', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            translations: {
              en: {
                'common.save': 'Save',
                'nav.home': 'Home',
                'homepage.hero.title': 'Welcome',
                'errors.404': 'Not Found',
              },
            },
          },
          pages: [
            {
              name: 'homepage',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                { type: 'link', children: ['$t:nav.home'] },
                { type: 'text', element: 'h1', children: ['$t:homepage.hero.title'] },
                { type: 'button', children: ['$t:common.save'] },
                { type: 'container', children: ['$t:errors.404'] },
              ],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('a[data-translation-key="nav.home"]')).toHaveText('Home')
        await expect(page.locator('h1')).toHaveText('Welcome')
        await expect(page.locator('button')).toHaveText('Save')
        await expect(page.getByText('Not Found', { exact: true })).toBeVisible()
      })

      // Server 11: Step 021 — single EN, SSR children token resolution
      await test.step('APP-LANGUAGES-021: Resolves translation tokens in children during SSR', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            translations: {
              en: { 'hero.title': 'Welcome to Our Platform', 'hero.cta': 'Get Started' },
            },
          },
          pages: [
            {
              name: 'homepage',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                { type: 'text', element: 'h1', children: ['$t:hero.title'] },
                { type: 'button', children: ['$t:hero.cta'] },
              ],
            },
          ],
        })
        await page.goto('/')
        const html = await page.content()
        expect(html).not.toContain('$t:')
        expect(html).toContain('Welcome to Our Platform')
        await expect(page.locator('h1')).toHaveText('Welcome to Our Platform')
        await expect(page.locator('button')).toHaveText('Get Started')
      })

      // Server 12: Step 022 — single EN, SSR props token resolution
      await test.step('APP-LANGUAGES-022: Resolves translation tokens in props during SSR', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            translations: {
              en: { 'close.label': 'Close dialog', 'search.placeholder': 'Type to search' },
            },
          },
          pages: [
            {
              name: 'homepage',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                { type: 'button', props: { 'aria-label': '$t:close.label' }, children: ['×'] },
                { type: 'input', props: { placeholder: '$t:search.placeholder' } },
              ],
            },
          ],
        })
        await page.goto('/')
        const html = await page.content()
        expect(html).not.toContain('$t:')
        await expect(page.locator('button')).toHaveAttribute('aria-label', 'Close dialog')
        await expect(page.locator('input')).toHaveAttribute('placeholder', 'Type to search')
      })

      // Server 13: Step 023 — single EN, SSR content token resolution
      await test.step('APP-LANGUAGES-023: Resolves translation tokens in content during SSR', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            translations: {
              en: {
                'hero.tagline': 'Build amazing apps',
                'footer.copyright': '© 2025 All rights reserved',
              },
            },
          },
          pages: [
            {
              name: 'homepage',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                { type: 'text', element: 'p', content: '$t:hero.tagline' },
                { type: 'container', element: 'footer', content: '$t:footer.copyright' },
              ],
            },
          ],
        })
        await page.goto('/')
        const html = await page.content()
        expect(html).not.toContain('$t:')
        await expect(page.locator('p')).toHaveText('Build amazing apps')
        await expect(page.locator('footer')).toHaveText('© 2025 All rights reserved')
      })

      await test.step('APP-LANGUAGES-024: No $t: symbols in rendered HTML', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            translations: {
              en: {
                'page.title': 'Home Page',
                'nav.home': 'Home',
                'hero.title': 'Welcome to Sovrium',
                'button.cta': 'Get Started',
              },
            },
          },
          pages: [
            {
              name: 'homepage',
              path: '/',
              meta: { lang: 'en-US', title: '$t:page.title', description: 'Test page' },
              components: [
                {
                  type: 'container',
                  element: 'nav',
                  children: [{ type: 'link', children: ['$t:nav.home'] }],
                },
                { type: 'text', element: 'h1', content: '$t:hero.title' },
                { type: 'button', children: ['$t:button.cta'] },
              ],
            },
          ],
        })
        await page.goto('/')
        const html = await page.content()
        expect(html.match(/\$t:/)).toBeNull()
        await expect(page).toHaveTitle('Home Page')
        await expect(page.locator('h1')).toHaveText('Welcome to Sovrium')
      })

      // Server 14: Steps 025+027+028 — EN+FR, routing + subdirectories
      await test.step('APP-LANGUAGES-025: Serves / with default language (cacheable)', async () => {
        await bootApp({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            detectBrowser: false,
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Home', description: 'Homepage' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page).toHaveURL('/')
        await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('English')
      })

      // Note: APP-LANGUAGES-026 requires browser locale - covered by @spec test only

      await test.step('APP-LANGUAGES-027: Renders homepage at /:lang/ with correct language', async () => {
        await forgetLanguagePreference(page)
        await page.goto('/fr/')
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('Français')
      })

      await test.step('APP-LANGUAGES-028: Navigates between language subdirectories', async () => {
        await forgetLanguagePreference(page)
        await page.goto('/fr/')
        await expect(page).toHaveURL('/fr/')
        await expect(page.locator('[data-testid="current-language"]')).toHaveText('Français')
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-en-US"]').click()
        await page.waitForURL('/en/')
        await expect(page).toHaveURL('/en/')
        await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
      })

      // ── Story: US-I18N-MULTI-LANGUAGE-APPS-REGRESSION-3 ──
      {
        const { ADMIN } =
          await test.step('US-I18N-MULTI-LANGUAGE-APPS-REGRESSION-3: an operator’s remembered language survives into the documents the server composes, on their own app and on a mounted one', async () => {
            // Extended timeout: five server boots

            const ADMIN = {
              email: 'regression-admin@example.com',
              password: 'AdminPass123!',
              name: 'Regression Admin',
            }

            await startServerWithSchema(
              {
                name: 'regression-language-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                languages: {
                  default: 'en',
                  supported: [
                    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
                  ],
                  translations: {
                    en: { 'home.heading': 'Operator settings' },
                    fr: { 'home.heading': 'Réglages opérateur' },
                  },
                },
                components: [
                  {
                    name: 'language-switcher',
                    type: 'language-switcher',
                    props: { variant: 'dropdown' },
                  },
                ],
                pages: [
                  {
                    name: 'home',
                    path: '/',
                    meta: {
                      lang: 'en-US',
                      title: 'Settings',
                      description: 'Operator settings page',
                    },
                    components: [
                      { type: 'text', element: 'h1', content: '$t:home.heading' },
                      { component: 'language-switcher' },
                    ],
                  },
                ],
                tables: [
                  { name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] },
                ],
              },
              { freshDatabase: true, adminBootstrap: ADMIN }
            )
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            return { ADMIN }
          })

        await test.step('APP-LANGUAGES-055: the remembered choice reaches the server, and only when it is remembered', async () => {
          await page.goto('/')
          expect(documentLang(await (await page.request.get('/')).text())).toBe('en-US')
          await page.locator('[data-testid="language-switcher"]').click()
          await page.locator('[data-testid="language-option-fr-FR"]').click()
          const named = await page.request.get('/', { maxRedirects: 0 })
          expect(named.status()).toBe(302)
          expect(named.headers()['location']).toBe('/fr/')
          const served = await (await page.request.get('/fr/')).text()
          expect(documentLang(served)).toBe('fr-FR')
          expect(firstElementText(served, 'h1')).toBe('Réglages opérateur')
        })

        await test.step('APP-LANGUAGES-056: the preference outranks the pinned meta.lang, and the URL prefix outranks the preference', async () => {
          // `en-US` on the prefixed address too: one spelling on every path — see
          // the note in `-056` above, and `APP-LANGUAGES-061`.
          const prefixed = await (await page.request.get('/en/')).text()
          expect(documentLang(prefixed)).toBe('en-US')
          expect(firstElementText(prefixed, 'h1')).toBe('Operator settings')
          // And the overruled preference is still standing afterwards — `/` still
          // names its address rather than having been reset by the `/en/` read.
          const stillStanding = await page.request.get('/', { maxRedirects: 0 })
          expect(stillStanding.status()).toBe(302)
          expect(stillStanding.headers()['location']).toBe('/fr/')
        })

        await test.step('APP-LANGUAGES-057: the mounted console follows the same preference, clamped to what it declares', async () => {
          expect(documentLang(await (await page.request.get('/_admin')).text())).toBe('fr-FR')
        })

        await test.step('APP-LANGUAGES-058: the account preference outranks the cookie', async () => {
          // Put THIS BROWSER back to English, so the cookie and the account
          // disagree and the rank is what decides rather than either store alone.
          await page.goto('/')
          await page.locator('[data-testid="language-switcher"]').click()
          await page.getByTestId('language-option-en-US').click()
          // English IS the default here, so this preference names no new address
          // and `/` is served rather than redirected.
          const backToDefault = await page.request.get('/', { maxRedirects: 0 })
          expect(backToDefault.status()).toBe(200)
          expect(documentLang(await backToDefault.text())).toBe('en-US')

          const saved = await page.request.post('/api/auth/update-user', {
            data: { language: 'fr' },
          })
          expect(saved.status()).toBe(200)
          const named = await page.request.get('/', { maxRedirects: 0 })
          expect(named.status()).toBe(302)
          expect(named.headers()['location']).toBe('/fr/')
          const served = await (await page.request.get('/fr/')).text()
          expect(documentLang(served)).toBe('fr-FR')
          expect(firstElementText(served, 'h1')).toBe('Réglages opérateur')
        })

        await test.step('APP-LANGUAGES-059: an undeclared language is refused at the write door', async () => {
          expect(
            (
              await page.request.post('/api/auth/update-user', { data: { language: 'de' } })
            ).status()
          ).toBe(400)
          // The account still carries the French saved in the step above, so `/`
          // still names `/fr/`: the refusal wrote nothing.
          const unchanged = await page.request.get('/', { maxRedirects: 0 })
          expect(unchanged.status()).toBe(302)
          expect(unchanged.headers()['location']).toBe('/fr/')
        })

        await test.step('APP-LANGUAGES-060: the account alone names the language when the browser keeps no cookie', async () => {
          await page.context().clearCookies({ name: 'sovrium_language' })
          const served = await page.request.get('/', { maxRedirects: 0 })
          expect(served.status()).toBe(302)
          expect(served.headers()['location']).toBe('/fr/')
        })

        await test.step('APP-LANGUAGES-064: an unprefixed choice recomposes the document', async () => {
          await startServerWithSchema({
            name: 'regression-reload-app',
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
              translations: {
                en: { 'home.heading': 'Operator settings' },
                fr: { 'home.heading': 'Réglages opérateur' },
              },
            },
            components: [
              {
                name: 'language-switcher',
                type: 'language-switcher',
                props: { variant: 'dropdown' },
              },
            ],
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en-US', title: 'Settings' },
                components: [
                  { type: 'text', element: 'h1', content: '$t:home.heading' },
                  { component: 'language-switcher' },
                ],
              },
            ],
          })
          await page.goto('/')
          await page.evaluate(() => {
            ;(window as unknown as Record<string, unknown>)['__sovriumSameDocument'] = true
          })
          await page.locator('[data-testid="language-switcher"]').click()
          await page.locator('[data-testid="language-option-fr-FR"]').click()
          await expect
            .poll(() =>
              page.evaluate(
                () => (window as unknown as Record<string, unknown>)['__sovriumSameDocument']
              )
            )
            .toBeUndefined()
        })

        await test.step('APP-LANGUAGES-065: a /{lang}/ address outranks the browser memory', async () => {
          await page.goto('/')
          await page.evaluate(() => localStorage.setItem('sovrium_language', 'fr'))
          await page.goto('/en/')
          await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
        })

        // Two more boots, on the operator from the first one — a reboot keeps the
        // database, so `bootstrap-admin` declines and that account is the one
        // that exists (see the note above `-060`).
        await test.step('APP-LANGUAGES-070: a page that does not exist is answered in the account’s language', async () => {
          await startServerWithSchema(
            {
              name: 'regression-language-not-found-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              languages: {
                default: 'en',
                supported: [
                  { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                  { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
                ],
                translations: {
                  en: { 'notFound.heading': 'Page not found' },
                  fr: { 'notFound.heading': 'Page introuvable' },
                },
              },
              pages: [
                {
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en-US', title: 'Home', description: 'The home page' },
                  components: [{ type: 'text', element: 'h1', content: 'Home' }],
                },
                {
                  name: 'not-found',
                  path: '/404',
                  components: [{ type: 'text', element: 'h1', content: '$t:notFound.heading' }],
                },
              ],
              tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
            },
            { adminBootstrap: ADMIN }
          )
          await forgetLanguagePreference(page)
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          expect(
            (
              await page.request.post('/api/auth/update-user', { data: { language: 'fr' } })
            ).status()
          ).toBe(200)
          const missing = await page.request.get('/no-such-page', { maxRedirects: 0 })
          expect(missing.status()).toBe(404)
          const html = await missing.text()
          expect(documentLang(html)).toBe('fr-FR')
          expect(firstElementText(html, 'h1')).toBe('Page introuvable')
        })

        await test.step('APP-LANGUAGES-071: the console’s French can be saved on a host that declares only English', async () => {
          await startServerWithSchema(
            {
              name: 'regression-single-language-host-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              languages: {
                default: 'en',
                supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
              },
              pages: [
                {
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en-US', title: 'Home', description: 'The home page' },
                  components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
                },
              ],
              tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
            },
            { adminBootstrap: ADMIN }
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          expect(
            (
              await page.request.post('/api/auth/update-user', { data: { language: 'de-DE' } })
            ).status()
          ).toBe(400)
          expect(
            (
              await page.request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
            ).status()
          ).toBe(200)
          expect(documentLang(await (await page.request.get('/_admin')).text())).toBe('fr-FR')
        })

        await test.step('APP-LANGUAGES-095: signing out forgets the language chosen in that browser', async () => {
          await startServerWithSchema({
            name: 'regression-sign-out-language-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
              translations: {
                en: { 'home.heading': 'Your loans' },
                fr: { 'home.heading': 'Vos emprunts' },
              },
            },
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { title: 'Loans', description: 'Your current loans' },
                components: [{ type: 'text', element: 'h1', content: '$t:home.heading' }],
              },
            ],
          })
          await page.goto('/')
          await page
            .context()
            .addCookies([
              { name: 'sovrium_language', value: 'fr', url: new URL('/', page.url()).href },
            ])
          await signUp({
            email: 'hugo.lambert@example.com',
            password: 'Glycine-Pont-81!',
            name: 'Hugo Lambert',
          })
          expect((await page.request.post('/api/auth/sign-out')).status()).toBe(200)
          const left = await page.context().cookies()
          expect(left.find((cookie) => cookie.name === 'sovrium_language')).toBeUndefined()
          const html = await (await page.request.get('/', { maxRedirects: 0 })).text()
          expect(documentLang(html)).toBe('en-US')
          expect(firstElementText(html, 'h1')).toBe('Your loans')
        })
      }
    }
  )
})

/** Validate `config` with the CLI and assert it is refused with every phrase in `mustSay`. */
async function expectValidateRefuses(
  config: Readonly<Record<string, unknown>>,
  mustSay: readonly string[]
): Promise<void> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.exitCode).toBe(1)
    for (const phrase of mustSay) expect(result.stderr).toContain(phrase)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}
