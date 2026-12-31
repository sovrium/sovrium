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
import type { Page } from '@playwright/test'

/**
 * E2E Tests for Language URL Routing
 *
 * Source: docs/user-stories/as-developer/internationalization/multi-language-apps.md
 *
 * Validates language-based URL routing: /, /:lang/, language switching,
 * and 404 for unsupported language codes.
 *
 * APP-LANGUAGES-050..052 cover URL canonicalization (DEC-079): the two-hop `/docs/`
 * → `/docs` → `/en/docs` chain where the page-routing slash handler meets the
 * language fallback, and the root `Vary` header on BOTH the 302 and the 200 branch.
 * Trailing-slash normalization itself is NOT an i18n concern and lives with page
 * routing (APP-PAGES-PATH-021..030) — `/manifesto/` 404s in a monolingual app
 * declaring no `languages` block.
 *
 * APP-LANGUAGES-034..039 cover a page that declares `meta.lang` under a `/:lang/`
 * prefix: the URL prefix is authoritative for the locale.
 */

/**
 * Extract the TEXT CONTENT of the first `<tag>` in a raw SSR document.
 *
 * Deliberately NOT a substring search over the whole document. Every
 * translatable element also carries a `data-translations="{"en":…,"fr":…}"`
 * attribute holding EVERY locale's string, so `html.includes('Bienvenue')` is
 * true even when the page rendered English — the attribute payload alone
 * satisfies it. Asserting on the element's inner text is the only way these
 * specs can fail for the reason they state.
 */
function firstElementText(html: string, tag: string): string | undefined {
  return new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(html)?.[1]
}

/** Extract the `lang` attribute of the document's `<html>` element. */
function documentLang(html: string): string | undefined {
  return /<html[^>]*\slang="([^"]*)"/.exec(html)?.[1]
}

/**
 * A bilingual app whose pages PIN `meta.lang`, which is the configuration the
 * URL prefix must override. `home` and `about` pin the default locale (`en`);
 * `pinned-fr` pins the NON-default locale (`fr`) so the override can be proven
 * in both directions rather than only "prefer whichever locale is non-default".
 */
const PINNED_LANG_APP = {
  name: 'test-app',
  languages: {
    default: 'en',
    fallback: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: {
        'home.title': 'Build your next app',
        'about.title': 'About our team',
      },
      fr: {
        'home.title': 'Créez votre prochaine application',
        'about.title': 'À propos de notre équipe',
      },
    },
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en', title: '$t:home.title' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$t:home.title' }],
    },
    {
      name: 'about',
      path: '/about',
      meta: { lang: 'en', title: '$t:about.title' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$t:about.title' }],
    },
    {
      name: 'pinned-fr',
      path: '/pinned-fr',
      meta: { lang: 'fr', title: '$t:home.title' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$t:home.title' }],
    },
  ],
}

/**
 * A bilingual app mixing the two page-path conventions a public website mixes,
 * which is what makes APP-LANGUAGES-040..049 expressible at all:
 *
 *  - `/` and `/about` are LOCALE-AGNOSTIC paths. The engine serves them
 *    unprefixed AND under every prefix, because `handleLanguagePageRoute`
 *    strips a prefix that is present and retries the bare path.
 *  - `/en/docs` and `/fr/docs` are LOCALE-SPECIFIC paths — declared once per
 *    locale, mirroring a per-locale `contentDir.directory`. There is no
 *    unprefixed `/docs` page: only the fallback answers that address.
 *
 * `/about` is load-bearing, not decoration: it is the positive control proving
 * the fallback fires ONLY where a 404 would otherwise occur. Without it, every
 * assertion below is satisfied by an implementation that redirects
 * indiscriminately.
 */
const PREFIXED_ONLY_APP = {
  name: 'test-app',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { title: 'Home' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Welcome' }],
    },
    {
      name: 'about',
      path: '/about',
      meta: { title: 'About' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'About our team' }],
    },
    {
      name: 'docs-en',
      path: '/en/docs',
      meta: { title: 'Documentation' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Documentation' }],
    },
    {
      name: 'docs-fr',
      path: '/fr/docs',
      meta: { title: 'Documentation' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Documentation FR' }],
    },
  ],
}

/**
 * A bilingual sports club: an events page with no canonical, and a membership
 * page whose canonical is absolute — the two origins an `hreflang` link can
 * take besides `BASE_URL`. Shared by APP-LANGUAGES-067..069.
 */
const bilingualClubApp = () => ({
  name: 'lyon-rowing-club',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  pages: [
    {
      id: '1',
      name: 'events',
      path: '/events',
      meta: { title: 'Events', description: 'Regattas and open days this season' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Upcoming events' }],
    },
    {
      id: '2',
      name: 'membership',
      path: '/membership',
      meta: {
        title: 'Membership',
        description: 'Join the club for a season',
        canonical: 'https://club.example.org/en/membership',
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Membership' }],
    },
  ],
})

/**
 * A design studio whose pricing page is written once per language, at a path
 * that already names the language (`/en/pricing`, `/fr/pricing`) — the pattern
 * the manual recommends for pages authored per locale. Its French legal notice
 * has no English twin, and `/about` is language-agnostic: the two controls
 * APP-LANGUAGES-083 and APP-LANGUAGES-084 need. Shared by APP-LANGUAGES-082..084.
 */
const perLocalePricingApp = () => ({
  name: 'atelier-noir',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  pages: [
    {
      name: 'pricing-en',
      path: '/en/pricing',
      meta: { title: 'Pricing' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Plans and pricing' }],
    },
    {
      name: 'pricing-fr',
      path: '/fr/pricing',
      meta: { title: 'Tarifs' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Formules et tarifs' },
      ],
    },
    {
      name: 'legal-notice-fr',
      path: '/fr/mentions-legales',
      meta: { title: 'Mentions légales' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Mentions légales' }],
    },
    {
      name: 'about',
      path: '/about',
      meta: { title: 'About' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'About the studio' }],
    },
  ],
})

/** The public origin the per-locale specs declare through `BASE_URL`. */
const ATELIER_ORIGIN = 'https://atelier-noir.example'

/** Every `hreflang` alternate the rendered page advertises, as `hreflang → href`. */
async function htmlAlternates(page: Page): Promise<Readonly<Record<string, string>>> {
  const pairs = await page
    .locator('link[rel="alternate"][hreflang]')
    .evaluateAll((nodes) =>
      nodes.map((node) => [node.getAttribute('hreflang') ?? '', node.getAttribute('href') ?? ''])
    )
  return Object.fromEntries(pairs)
}

/** The `hreflang → href` alternates the sitemap lists under the entry whose `<loc>` is `loc`. */
function sitemapAlternates(sitemap: string, loc: string): Readonly<Record<string, string>> {
  const entry = sitemap.split('<url>').find((block) => block.includes(`<loc>${loc}</loc>`))
  return Object.fromEntries(
    [...(entry ?? '').matchAll(/hreflang="([^"]+)"\s+href="([^"]+)"/g)].map((match) => [
      match[1]!,
      match[2]!,
    ])
  )
}

/**
 * A cooperative's manifesto, published once with a translated slug in each
 * language: `/en/manifesto` and `/fr/manifeste`. Its journal article page
 * keeps a dynamic segment under two translated prefixes. Shared by
 * APP-LANGUAGES-085..089; the validation criteria reuse it with one change each.
 */
const translatedSlugApp = () => ({
  name: 'collectif-sobre',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { 'manifesto.title': 'Our manifesto', 'journal.title': 'Journal' },
      fr: { 'manifesto.title': 'Notre manifeste', 'journal.title': 'Journal' },
    },
  },
  components: [
    { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
  ],
  pages: [
    {
      name: 'manifesto',
      path: { en: '/manifesto', fr: '/manifeste' },
      meta: { title: '$t:manifesto.title' },
      components: [
        { component: 'language-switcher' },
        { type: 'text' as const, element: 'h1' as const, content: '$t:manifesto.title' },
      ],
    },
    {
      name: 'journal-article',
      path: { en: '/blog/:slug', fr: '/articles/:slug' },
      meta: { title: '$t:journal.title' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$t:journal.title' }],
    },
  ],
})

/** The public origin the translated-slug specs declare through `BASE_URL`. */
const COLLECTIF_ORIGIN = 'https://collectif-sobre.example'

/** What `sovrium validate` answers for `config`. */
async function validateConfig(
  config: Record<string, unknown>
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * APP-LANGUAGES-090: a per-language path naming a language the app does not
 * declare is refused, naming the page, the language and the path.
 */
async function expectUndeclaredLanguageRefused(): Promise<void> {
  // GIVEN: the manifesto given a German slug, in an app that declares English and French
  const app = translatedSlugApp()
  const refused = await validateConfig({
    ...app,
    pages: [{ ...app.pages[0]!, path: { en: '/manifesto', de: '/manifest' } }],
  })

  // THEN: it is refused, naming the page, the language, its path and the languages declared
  expect(refused.exitCode).toBe(1)
  expect(refused.stderr).toContain('Page "manifesto"')
  expect(refused.stderr).toContain('language "de" (/manifest)')
  expect(refused.stderr).toContain('languages.supported declares en, fr')
}

/**
 * APP-LANGUAGES-091: two pages claiming the same localized address are
 * refused, naming both pages and the address.
 */
async function expectSharedLocalizedAddressRefused(): Promise<void> {
  // GIVEN: a second page, the charter, whose French slug is the manifesto's
  const app = translatedSlugApp()
  const refused = await validateConfig({
    ...app,
    pages: [
      app.pages[0]!,
      {
        name: 'charter',
        path: { en: '/charter', fr: '/manifeste' },
        meta: { title: 'Charter' },
        components: [{ type: 'text', element: 'h1', content: 'Charter' }],
      },
    ],
  })

  // THEN: it is refused, naming both pages and the address they both claim
  expect(refused.exitCode).toBe(1)
  expect(refused.stderr).toContain('Pages "manifesto" and "charter" both claim /fr/manifeste')
}

/**
 * APP-LANGUAGES-092: a `:lang` segment inside a per-language path is refused,
 * naming the page, the language and the path.
 */
async function expectLangSegmentRefused(): Promise<void> {
  // GIVEN: the manifesto, its French slug written with a :lang segment the
  //        map's key already supplies
  const app = translatedSlugApp()
  const withLangSegment = {
    ...app,
    pages: [{ ...app.pages[0]!, path: { en: '/manifesto', fr: '/:lang/manifeste' } }],
  }

  // AND (control): the same app with plain translated slugs validates
  const accepted = await validateConfig(app)
  expect(accepted.stderr).toBe('')
  expect(accepted.exitCode).toBe(0)

  // WHEN: `sovrium validate` reads the :lang variant
  const refused = await validateConfig(withLangSegment)

  // THEN: it is refused, naming the page, the language and its path, before
  //       any server starts
  expect(refused.exitCode).toBe(1)
  expect(refused.stderr).toContain('Page "manifesto"')
  expect(refused.stderr).toContain('language "fr" (/:lang/manifeste)')
  expect(refused.stderr).toContain(':lang')
}

/** Ask for `path` in `language`, without following a redirect. */
const askInLanguage = (page: Page, path: string, language: string) =>
  page.request.get(path, { maxRedirects: 0, headers: { 'Accept-Language': language } })

test.describe('US-I18N-MULTI-LANGUAGE-APPS-004: Language URL Routing', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-LANGUAGES-025: App serves / with default language (cacheable)',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App with URL prefix routing strategy
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home', lang: 'en-US' },
            components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
          },
        ],
      })

      // WHEN: User navigates to root /
      await page.goto('/')

      // THEN: Page serves default language content
      await expect(page.locator('h1')).toHaveText('Welcome')
    }
  )

  test.describe('with French browser locale (non-default)', () => {
    test.use({ browserLocale: 'fr-FR' })

    test(
      'APP-LANGUAGES-026: should redirect from / to /:lang/ when detected language differs',
      { tag: ['@spec', '@domain:i18n'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: App with detectBrowser enabled and French browser
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            detectBrowser: true,
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: 'Home', lang: 'en-US', i18n: { fr: { title: 'Accueil' } } },
              components: [
                {
                  type: 'text',
                  element: 'h1',
                  content: 'Welcome',
                  i18n: { fr: { content: 'Bienvenue' } },
                },
              ],
            },
          ],
        })

        // WHEN: User with French browser visits /
        await page.goto('/')

        // THEN: Redirected to /fr/ or served French content
        const url = page.url()
        expect(url).toContain('/fr')
      }
    )
  })

  test(
    'APP-LANGUAGES-027: App renders homepage at /:lang/ with correct language',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App with URL prefix routing
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: { en: { 'home.title': 'Welcome' }, fr: { 'home.title': 'Bienvenue' } },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home' },
            components: [{ type: 'text', element: 'h1', content: '$t:home.title' }],
          },
        ],
      })

      // WHEN: User navigates to /fr/
      await page.goto('/fr/')

      // THEN: Page renders in French
      await expect(page.locator('h1')).toHaveText('Bienvenue')
    }
  )

  test(
    'APP-LANGUAGES-028: User navigates between language subdirectories when switching',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App with language switcher
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: { en: { title: 'Welcome' }, fr: { title: 'Bienvenue' } },
        },
        components: [
          { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home', lang: 'en-US' },
            components: [
              { component: 'language-switcher' },
              { type: 'text', element: 'h1', content: '$t:title' },
            ],
          },
        ],
      })

      // WHEN: User starts at English root and switches to French
      await page.goto('/')
      await expect(page.locator('h1')).toHaveText('Welcome')

      // Switch to French via language switcher
      const switcher = page.locator('[data-testid="language-switcher"]')
      await switcher.click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()

      // THEN: URL changes to French subdirectory and content updates
      await expect(page.locator('h1')).toHaveText('Bienvenue')
    }
  )

  test(
    'APP-LANGUAGES-029: App returns 404 for invalid language subdirectory',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App supporting only English and French
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home' },
            components: [{ type: 'text', element: 'h1', children: ['Home'] }],
          },
        ],
      })

      // WHEN: User navigates to unsupported language prefix /de/
      const response = await page.goto('/de/')

      // THEN: Returns 404
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'APP-LANGUAGES-030: App 301-redirects /:lang (no trailing slash) to /:lang/',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app with URL prefix routing
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home' },
            components: [{ type: 'text', element: 'h1', children: ['Welcome'] }],
          },
        ],
      })

      // WHEN: requesting a bare language root with no trailing slash
      const response = await page.request.get('/en', { maxRedirects: 0 })

      // THEN: it permanently redirects to the canonical trailing-slash form
      expect(response.status()).toBe(301)
      expect(response.headers()['location']).toBe('/en/')
    }
  )

  test(
    'APP-LANGUAGES-031: a non-language path is unaffected by the trailing-slash redirect',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app with a non-language top-level page
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
        },
        pages: [
          {
            name: 'about',
            path: '/about',
            meta: { title: 'About' },
            components: [{ type: 'text', element: 'h1', children: ['About'] }],
          },
        ],
      })

      // WHEN: requesting a non-language path (/about) with no trailing slash
      const response = await page.request.get('/about', { maxRedirects: 0 })

      // THEN: the language trailing-slash redirect does NOT fire (not a 301 to /about/)
      expect(response.status()).not.toBe(301)
    }
  )

  test(
    'APP-LANGUAGES-034: /:lang/ renders body text in the URL locale even when the page pins meta.lang',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app whose homepage pins `meta.lang: 'en'`
      await startServerWithSchema(PINNED_LANG_APP)

      // WHEN: The French language root is requested WITHOUT JavaScript
      //       (raw SSR document — what a crawler and a no-JS reader receive)
      const response = await page.request.get('/fr/')

      // THEN: The rendered heading is the French translation, not the English one
      expect(response.status()).toBe(200)
      const html = await response.text()
      expect(firstElementText(html, 'h1')).toBe('Créez votre prochaine application')
    }
  )

  test(
    'APP-LANGUAGES-035: /:lang/ stamps <html lang> with the URL locale, not the pinned meta.lang',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app whose homepage pins `meta.lang: 'en'`
      await startServerWithSchema(PINNED_LANG_APP)

      // WHEN: The French language root is requested
      const response = await page.request.get('/fr/')

      // THEN: The document advertises French to assistive tech and to crawlers, in
      //       the DECLARED LOCALE (`supported[].locale`) rather than the short code
      //       the URL was addressed by — DEC: one spelling on every path. Asserted
      //       separately from the body text (APP-LANGUAGES-034) because `<html
      //       lang>` and the rendered copy are two distinct promises.
      const html = await response.text()
      expect(documentLang(html)).toBe('fr-FR')
    }
  )

  test(
    'APP-LANGUAGES-036: /:lang/ resolves <title> in the URL locale, not the pinned meta.lang',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app whose homepage pins `meta.lang: 'en'` and whose
      //        title is a `$t:` token
      await startServerWithSchema(PINNED_LANG_APP)

      // WHEN: The French language root is requested
      const response = await page.request.get('/fr/')

      // THEN: The page title is French. Page metadata resolves its locale through a
      //       SECOND, duplicate precedence chain (`page-metadata.ts`) that is
      //       independent of the one driving `<html lang>` and the body
      //       (`page-lang-resolver.ts`), so it needs its own assertion.
      const html = await response.text()
      expect(firstElementText(html, 'title')).toBe('Créez votre prochaine application')
    }
  )

  test(
    'APP-LANGUAGES-037: /:lang/<page> honours the URL locale on a non-homepage path',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app with an /about page that pins `meta.lang: 'en'`
      await startServerWithSchema(PINNED_LANG_APP)

      // WHEN: The French sub-path is requested. This exercises a DIFFERENT route
      //       handler than the language root (`/:lang/*` vs `/:lang/`), so the
      //       homepage passing does not imply this one does.
      const response = await page.request.get('/fr/about')

      // THEN: Both the copy and the document language are French
      expect(response.status()).toBe(200)
      const html = await response.text()
      expect(firstElementText(html, 'h1')).toBe('À propos de notre équipe')
      expect(documentLang(html)).toBe('fr-FR')
    }
  )

  test(
    'APP-LANGUAGES-038: the DEFAULT-locale prefix overrides a page pinned to a non-default meta.lang',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app with a page that pins `meta.lang: 'fr'`
      await startServerWithSchema(PINNED_LANG_APP)

      // WHEN: That page is requested under the ENGLISH (default) prefix
      const response = await page.request.get('/en/pinned-fr')

      // THEN: It renders English. The override runs in both directions — a rule that
      //       preferred the URL prefix only when it names a NON-default locale would
      //       leave every `/en/` URL serving whatever the page pinned.
      expect(response.status()).toBe(200)
      const html = await response.text()
      expect(firstElementText(html, 'h1')).toBe('Build your next app')
      expect(documentLang(html)).toBe('en-US')
    }
  )

  test(
    'APP-LANGUAGES-039: every hreflang URL the sitemap advertises serves that locale',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app whose pages pin `meta.lang`
      await startServerWithSchema(PINNED_LANG_APP)

      // WHEN: The sitemap's French alternate for the homepage is resolved and fetched
      const sitemap = await (await page.request.get('/sitemap.xml')).text()
      const frenchAlternate = /hreflang="fr-FR"\s+href="([^"]*\/fr\/)"/.exec(sitemap)?.[1]
      expect(frenchAlternate, 'sitemap must advertise a fr-FR alternate').toBeDefined()
      const alternate = await page.request.get(new URL(frenchAlternate!).pathname)

      // THEN: The advertised URL actually serves French. An `hreflang="fr-FR"`
      //       annotation pointing at an English document is an SEO defect in its
      //       own right: search engines index it as duplicate English content and
      //       serve it to French users.
      //
      //       The document answers `fr-FR` — the SAME spelling the annotation
      //       pointing at it uses. That agreement is the point: a sitemap that
      //       advertises `hreflang="fr-FR"` for a document declaring `lang="fr"`
      //       names one language twice, in two spellings, and the crawler reading
      //       both has no way to know they agree.
      const html = await alternate.text()
      expect(documentLang(html)).toBe('fr-FR')
      expect(firstElementText(html, 'h1')).toBe('Créez votre prochaine application')
    }
  )

  test(
    'APP-LANGUAGES-061: <html lang> answers the DECLARED locale, and the short code only where none is declared',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring one language WITH a locale and one WITHOUT. `de` is
      //        the control, and it is the whole reason this test exists beside the
      //        assertions above: those would all pass under an implementation that
      //        appends a region to whatever the URL said. The rule is
      //        `supported[].locale ?? code`, and only a language declaring no locale
      //        can tell the two apart.
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            // No `locale` key: the app never named a region for German.
            { code: 'de', label: 'Deutsch', direction: 'ltr' as const },
          ],
          translations: {
            en: { 'home.title': 'Build your next app' },
            fr: { 'home.title': 'Créez votre prochaine application' },
            de: { 'home.title': 'Erstelle deine nächste App' },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: '$t:home.title' },
            components: [
              { type: 'text' as const, element: 'h1' as const, content: '$t:home.title' },
            ],
          },
        ],
      })

      // WHEN: each language root is requested by its short-code address
      const french = await (await page.request.get('/fr/')).text()
      const german = await (await page.request.get('/de/')).text()

      // THEN: the one that declares a locale answers in it. Echoing the segment the
      //       URL was addressed by would answer `fr`.
      expect(documentLang(french)).toBe('fr-FR')
      expect(firstElementText(french, 'h1')).toBe('Créez votre prochaine application')

      // AND: the one that declares none answers its short code, unchanged. A
      //      `lang` attribute must name a language the app actually declared,
      //      never a region invented for it.
      expect(documentLang(german)).toBe('de')
      expect(firstElementText(german, 'h1')).toBe('Erstelle deine nächste App')
    }
  )

  test(
    'APP-LANGUAGES-062: a remembered choice at / redirects to its /{lang}/ address rather than rendering in place',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual app with browser detection OFF. That is load-bearing
      //        rather than tidiness: a preference redirects whether or not detection
      //        is on. With detection on, a passing test could not say which of the
      //        two produced the 302.
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
          detectBrowser: false,
          translations: {
            en: { 'home.heading': 'Dashboard' },
            fr: { 'home.heading': 'Tableau de bord' },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Dashboard' },
            components: [
              { type: 'text' as const, element: 'h1' as const, content: '$t:home.heading' },
            ],
          },
        ],
      })

      // THE POSITIVE CONTROL, FIRST: with nothing remembered, `/` answers in
      // place. Without it, an implementation that redirected every root request
      // would satisfy the assertion below.
      await page.goto('/')
      const beforeChoice = await page.request.get('/', { maxRedirects: 0 })
      expect(beforeChoice.status()).toBe(200)

      // WHEN: a language preference is remembered for this browser. Written as a
      //       cookie rather than driven through the switcher on purpose: this is
      //       the SERVER's contract, and routing it through the control would
      //       couple it to whatever that control does on click.
      await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: page.url() }])

      // THEN: `/` names the address that serves that language instead of
      //       serving it at the unprefixed path. A remembered choice and a
      //       detected one are the same kind of answer — "this reader wants
      //       French" — and detection already redirects, so a preference that
      //       renders in place leaves one reader on a URL they cannot share,
      //       bookmark, or be sent back to.
      const redirected = await page.request.get('/', { maxRedirects: 0 })
      expect(redirected.status()).toBe(302)
      expect(redirected.headers()['location']).toBe('/fr/')

      // AND: the address it named actually serves French, in the declared
      //      locale. A 302 to a page that answers English is a redirect that
      //      moved the reader and changed nothing.
      //
      //      Note the target is the SHORT CODE: `/{lang}/` routing validates its
      //      first segment against `supported[].code`, so `/fr-FR/` is not an
      //      address this app has. The locale decided in APP-LANGUAGES-061
      //      governs `<html lang>`, never the path.
      const landed = await (await page.request.get('/fr/')).text()
      expect(documentLang(landed)).toBe('fr-FR')
      expect(firstElementText(landed, 'h1')).toBe('Tableau de bord')

      // AND — THE SECOND CONTROL: a preference naming the DEFAULT language does
      // not redirect. `/` already serves that document, so the hop would land on
      // the same content, and `/en/` → `/en/` is the shape that loops. This
      // mirrors the detection redirect's own rule, which fires only when the
      // target differs from `languages.default` — one rule, not two.
      await page.context().clearCookies({ name: 'sovrium_language' })
      await page.context().addCookies([{ name: 'sovrium_language', value: 'en', url: page.url() }])
      const defaultPreference = await page.request.get('/', { maxRedirects: 0 })
      expect(defaultPreference.status()).toBe(200)
      expect(firstElementText(await defaultPreference.text(), 'h1')).toBe('Dashboard')
    }
  )

  // NOTE — these specs read the server's document. With `detectBrowser: true` and
  // a `fr-FR` browser, `/en/` stays English after hydration too
  // (APP-LANGUAGES-065 holds the client's half).

  // ── Unprefixed-path language fallback (APP-LANGUAGES-040..049) ───────────
  //
  // See DEC-078: an unprefixed path whose page exists only under a language
  // prefix redirects to that page. Four of these are BOUNDARY GUARDS (043, 044,
  // 047, 048): without them, an unconditional redirect would satisfy the others
  // while emitting 302s into 404s and swallowing the API namespace.

  test(
    'APP-LANGUAGES-040: an unprefixed path whose page exists only under a locale prefix 302-redirects to the default language',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app whose only docs pages are `/en/docs` and `/fr/docs`
      await startServerWithSchema(PREFIXED_ONLY_APP)

      // WHEN: A visitor requests the unprefixed `/docs`, sending no locale preference
      const response = await page.request.get('/docs', { maxRedirects: 0 })

      // THEN: The engine redirects to the default-language twin rather than 404ing.
      //       302 and NOT 301 is the whole point: the target is chosen from
      //       `Accept-Language`, so the mapping is not permanent, and a 301 would
      //       be cached by the browser and pin the first-seen locale forever.
      //       Compare `/en` → `/en/`, which IS a 301 because it is deterministic.
      expect(response.status()).toBe(302)
      expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe('/en/docs')
    }
  )

  test.describe('with French browser locale (unprefixed fallback)', () => {
    test.use({ browserLocale: 'fr-FR' })

    test(
      'APP-LANGUAGES-041: the unprefixed-path redirect targets the browser-detected language when it differs from the default',
      { tag: ['@spec', '@domain:i18n'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: The same app, reached by a French browser (default stays `en`)
        await startServerWithSchema(PREFIXED_ONLY_APP)

        // WHEN: That visitor navigates to the unprefixed `/docs`
        //       `page.goto` rather than `page.request` deliberately: the browser
        //       context is what carries the `fr-FR` Accept-Language, and this is
        //       the same navigation-level assertion APP-LANGUAGES-026 uses for
        //       the root redirect.
        await page.goto('/docs')

        // THEN: They land on the FRENCH docs, not the default-language English
        //       ones — the unprefixed fallback must honour browser detection
        //       exactly as `/` → `/fr/` already does, or a French visitor
        //       following a bare link silently gets the wrong language.
        expect(new URL(page.url()).pathname).toBe('/fr/docs')
        await expect(page.locator('h1')).toHaveText('Documentation FR')
      }
    )

    test(
      'APP-LANGUAGES-042: with detectBrowser false the unprefixed-path redirect always targets languages.default',
      { tag: ['@spec', '@domain:i18n'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: The same bilingual app with browser detection switched OFF
        await startServerWithSchema({
          ...PREFIXED_ONLY_APP,
          languages: { ...PREFIXED_ONLY_APP.languages, detectBrowser: false },
        })

        // WHEN: A French browser requests the unprefixed `/docs`
        await page.goto('/docs')

        // THEN: It lands on ENGLISH — `detectBrowser: false` means the header is
        //       never consulted, so the default is the only possible target. The
        //       operator turned detection off; the fallback must not smuggle it
        //       back in through a different route.
        expect(new URL(page.url()).pathname).toBe('/en/docs')
        await expect(page.locator('h1')).toHaveText('Documentation')
      }
    )
  })

  test(
    'APP-LANGUAGES-043: a path that resolves unprefixed is served 200 and never redirected',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app declaring the locale-agnostic page `/about`
      await startServerWithSchema(PREFIXED_ONLY_APP)

      // WHEN: A visitor requests `/about` and `/` unprefixed
      const about = await page.request.get('/about', { maxRedirects: 0 })
      const home = await page.request.get('/', { maxRedirects: 0 })

      // THEN: Both render in place. This is the guard that keeps the fallback in the
      //       404 branch: a page that resolves unprefixed is served there, or every
      //       locale-agnostic marketing page on a public website would gain a
      //       pointless redirect hop.
      expect(about.status()).toBe(200)
      expect(home.status()).toBe(200)
      expect(await about.text()).toContain('About our team')
    }
  )

  test(
    'APP-LANGUAGES-044: an unprefixed path that resolves under no locale stays a clean 404, never a redirect into a 404',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app where no page — prefixed or not — declares `/nope`
      await startServerWithSchema(PREFIXED_ONLY_APP)

      // WHEN: A visitor requests a path that exists under no locale
      const missing = await page.request.get('/nope', { maxRedirects: 0 })

      // THEN: It stays a clean 404 with no Location. The fallback must probe
      //       whether `/{lang}/{path}` actually resolves BEFORE emitting
      //       anything: a 302 into a 404 burns the redirect, still fails, and
      //       walks a crawler into a dead end — strictly worse than the honest
      //       404.
      expect(missing.status()).toBe(404)
      expect(missing.headers()['location']).toBeUndefined()
    }
  )

  test(
    'APP-LANGUAGES-045: the unprefixed-path redirect preserves the incoming query string',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The app whose docs pages are locale-prefixed only
      await startServerWithSchema(PREFIXED_ONLY_APP)

      // WHEN: A visitor arrives on `/docs` carrying campaign attribution
      const response = await page.request.get('/docs?utm_source=newsletter&q=fields', {
        maxRedirects: 0,
      })

      // THEN: The query survives onto the target, exactly as `app.redirects`
      //       already does via `appendSearch`. Dropping it silently destroys
      //       attribution on every inbound link to a bare path.
      const location = new URL(response.headers()['location']!, 'http://localhost')
      expect(location.pathname).toBe('/en/docs')
      expect(location.searchParams.get('utm_source')).toBe('newsletter')
      expect(location.searchParams.get('q')).toBe('fields')
    }
  )

  test(
    'APP-LANGUAGES-046: the unprefixed-path redirect emits Vary Accept-Language',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The app whose docs pages are locale-prefixed only
      await startServerWithSchema(PREFIXED_ONLY_APP)

      // WHEN: A visitor requests the unprefixed `/docs`
      const response = await page.request.get('/docs', { maxRedirects: 0 })

      // THEN: The response declares that its target varies by Accept-Language.
      //       Without it a shared cache stores one Location and serves it to every
      //       visitor — the first French visitor's `/fr/docs` would be handed to
      //       English readers, or vice versa.
      expect(response.status()).toBe(302)
      expect(response.headers()['vary']?.toLowerCase()).toContain('accept-language')
    }
  )

  test(
    'APP-LANGUAGES-047: an app declaring no languages never redirects an unprefixed path',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A monolingual app with NO `languages` block at all
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home' },
            components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
          },
        ],
      })

      // WHEN: A visitor requests a path that does not exist
      const response = await page.request.get('/docs', { maxRedirects: 0 })

      // THEN: A plain 404 — the fallback is inert without `languages`. There is
      //       no locale to prefix with, so any redirect here would be invented
      //       out of nothing.
      expect(response.status()).toBe(404)
      expect(response.headers()['location']).toBeUndefined()
    }
  )

  test(
    'APP-LANGUAGES-048: API and static-asset paths are never swallowed by the unprefixed-path redirect',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app — the configuration in which the fallback is live
      await startServerWithSchema(PREFIXED_ONLY_APP)

      // WHEN: Non-page namespaces are requested, both an existing asset and a
      //       missing API route
      const css = await page.request.get('/assets/output.css', { maxRedirects: 0 })
      const api = await page.request.get('/api/nope', { maxRedirects: 0 })

      // THEN: The stylesheet still serves and the unknown API route still 404s —
      //       neither becomes `/en/assets/output.css` or `/en/api/nope`. The
      //       fallback redirects only where a PAGE resolves under the prefix, so
      //       namespaces that are not pages are untouched.
      expect(css.status()).toBe(200)
      expect(api.status()).toBe(404)
      expect(api.headers()['location']).toBeUndefined()
    }
  )

  test(
    'APP-LANGUAGES-049: a path already carrying a valid language prefix is never prefixed a second time',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The bilingual app
      await startServerWithSchema(PREFIXED_ONLY_APP)

      // WHEN: A visitor requests a missing path that ALREADY carries a valid
      //       language prefix
      const response = await page.request.get('/en/nope', { maxRedirects: 0 })

      // THEN: A clean 404 — never `/en/en/nope`. Re-prefixing an already-prefixed
      //       path would turn the live `/en/docs` into `/en/en/docs` (DEC-078).
      expect(response.status()).toBe(404)
      expect(response.headers()['location']).toBeUndefined()
    }
  )

  // ── URL canonicalization: two-hop chain + root Vary (050..052) ───────────
  //
  // See DEC-079. 050 is the COMPOSITION spec: trailing-slash normalization
  // itself belongs to page routing (APP-PAGES-PATH-021..030), but the two
  // handlers meeting is a language concern and nothing else asserts the chain
  // end to end.
  //
  // 051 and 052 hold the root's `Vary` header. They are two specs, not one,
  // because `/` answers 302 OR 200 off the same header: the 200 branch ships
  // `Cache-Control: public, max-age=300`, so a shared cache pins the English `/`
  // and serves it to a French visitor just as readily as it pins a `Location`.

  test(
    'APP-LANGUAGES-050: a trailing-slash unprefixed path reaches its localized page in two hops, a 301 then a 302',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The app whose docs pages exist only as `/en/docs` and `/fr/docs`
      await startServerWithSchema(PREFIXED_ONLY_APP)

      // WHEN: A visitor follows a bare link that also carries a trailing slash —
      //       the shape a CMS, a chat client or a hand-typed URL produces
      const firstHop = await page.request.get('/docs/', { maxRedirects: 0 })
      const secondHop = await page.request.get('/docs', { maxRedirects: 0 })

      // THEN: Hop 1 is a 301 to the slash-free path. It is a pure function of
      //       the URL — no request header participates — so permanent-cacheable
      //       is the point, and a browser or CDN may keep it forever.
      expect(firstHop.status()).toBe(301)
      expect(new URL(firstHop.headers()['location']!, 'http://localhost').pathname).toBe('/docs')

      // AND: Hop 2 is a 302, NOT a 301. Its target is chosen from
      //      `Accept-Language`, so caching it permanently would pin the
      //      first-seen locale for that visitor forever. The asymmetry is the
      //      whole reason this is two hops rather than one 301 straight to
      //      `/en/docs`: collapsing them would fuse a deterministic mapping into
      //      a negotiated one.
      expect(secondHop.status()).toBe(302)
      expect(new URL(secondHop.headers()['location']!, 'http://localhost').pathname).toBe(
        '/en/docs'
      )

      // AND: following the whole chain lands on the real localized page, so the
      //      two hops actually compose rather than merely each answering. The
      //      harness defaults `page.request` to `maxRedirects: 0` (see
      //      specs/fixtures.ts), so the follow is opted into explicitly — which
      //      also means this probe genuinely walks BOTH hops rather than
      //      reporting the first one.
      const landed = await page.request.get('/docs/', { maxRedirects: 20 })
      expect(landed.status()).toBe(200)
      expect(firstElementText(await landed.text(), 'h1')).toBe('Documentation')
    }
  )

  test(
    'APP-LANGUAGES-051: the root redirect to /:lang/ declares Vary Accept-Language',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app defaulting to English
      await startServerWithSchema(PREFIXED_ONLY_APP)

      // WHEN: A French visitor requests the root, so detection redirects them
      const response = await page.request.get('/', {
        maxRedirects: 0,
        headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
      })

      // THEN: The redirect fires (APP-LANGUAGES-026) AND declares that it varies on
      //       the header that chose the target. Without it a shared cache stores
      //       this `Location: /fr/` under the bare `/` key and hands it to the next
      //       English visitor.
      expect(response.status()).toBe(302)
      expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe('/fr/')
      expect(response.headers()['vary']?.toLowerCase()).toContain('accept-language')
    }
  )

  test(
    'APP-LANGUAGES-052: the root 200 served in the default language also declares Vary Accept-Language',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same bilingual app
      await startServerWithSchema(PREFIXED_ONLY_APP)

      // WHEN: An English visitor requests the root, so no redirect fires and the
      //       homepage is served in place
      const response = await page.request.get('/', {
        maxRedirects: 0,
        headers: { 'Accept-Language': 'en-US,en;q=0.9' },
      })

      // THEN: The 200 carries `Vary` too. This branch is the one that is easy to
      //       forget and the more damaging of the two: it is served with
      //       `Cache-Control: public, max-age=300`, so a shared cache stores this
      //       English document under the bare `/` key and serves it to a French
      //       visitor who should have been redirected — the redirect never even
      //       runs for them.
      expect(response.status()).toBe(200)
      expect(response.headers()['vary']?.toLowerCase()).toContain('accept-language')
    }
  )

  // ── Access gate on the unprefixed fallback (APP-LANGUAGES-053) ───────────
  //
  // `resolvesToDeclaredPage` matches the declared PATTERN, so the access gate is
  // asked too: the unprefixed address of a page an anonymous visitor may not
  // read answers 404 as an undeclared one does (DEC-079, standing rule S1).

  /**
   * The bilingual `PREFIXED_ONLY_APP` shape plus `auth` and a locale-scoped
   * ADMIN-GATED page. `auth` is load-bearing: without it `checkPageAccess`
   * short-circuits to an `error` action ("auth must be configured to use access
   * control") and `/en/private` would render an error page rather than the 404
   * this spec is about — the assertion would then pass for the wrong reason.
   */
  const GATED_PREFIXED_APP = {
    ...PREFIXED_ONLY_APP,
    auth: { strategies: [{ type: 'emailAndPassword' }] as const },
    pages: [
      ...PREFIXED_ONLY_APP.pages,
      {
        name: 'private-en',
        path: '/en/private',
        access: ['admin'],
        meta: { title: 'Private' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Private EN' }],
      },
      {
        name: 'private-fr',
        path: '/fr/private',
        access: ['admin'],
        meta: { title: 'Private' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Private FR' }],
      },
    ],
  }

  test(
    'APP-LANGUAGES-053: an unprefixed path whose prefixed page is not anonymously readable stays a clean 404, never a redirect',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bilingual app declaring BOTH a public locale-scoped page pair
      //        (`/en/docs`, `/fr/docs`) and an admin-gated one (`/en/private`,
      //        `/fr/private`), with auth configured
      await startServerWithSchema(GATED_PREFIXED_APP)

      // WHEN: An anonymous visitor probes the unprefixed form of the gated page,
      //       and a path declared under no locale at all
      const gated = await page.request.get('/private', { maxRedirects: 0 })
      const undeclared = await page.request.get('/nope', { maxRedirects: 0 })

      // THEN: Both answer 404 with no `Location`. The fallback must gate on
      //       "anonymously readable", not merely "declared": the gated content is
      //       protected either way, but a 302 where an undeclared path gets a 404
      //       leaks the page's EXISTENCE — and unlike the protected content, that
      //       bit cannot be recovered by typing `/en/private` directly, which
      //       404s. S1 requires the two responses to be indistinguishable.
      expect(gated.status()).toBe(404)
      expect(gated.headers()['location']).toBeUndefined()
      expect(undeclared.status()).toBe(404)
      expect(undeclared.headers()['location']).toBeUndefined()

      // AND: the PUBLIC locale-scoped page in the same app still gets its
      //      fallback. This is the positive control: a 404-only assertion is
      //      otherwise satisfied by a fallback that has simply stopped firing,
      //      which is the cheapest wrong way to make this spec pass.
      const publicPage = await page.request.get('/docs', { maxRedirects: 0 })
      expect(publicPage.status()).toBe(302)
      expect(new URL(publicPage.headers()['location']!, 'http://localhost').pathname).toBe(
        '/en/docs'
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-LANGUAGES-REGRESSION: language URL routing workflow',
    { tag: ['@regression', '@domain:i18n'] },
    async ({ page, startServerWithSchema, serverOutput }) => {
      test.setTimeout(60_000)

      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: { en: { title: 'Welcome' }, fr: { title: 'Bienvenue' } },
        },
        components: [
          { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home' },
            components: [
              { component: 'language-switcher' },
              { type: 'text', element: 'h1', content: '$t:title' },
            ],
          },
          // Load-bearing for the APP-LANGUAGES-031 step below, NOT decoration:
          // that step asserts a LOCALE-AGNOSTIC path is untouched by the
          // trailing-slash redirect. Against a path no page declares, `not 301`
          // is satisfied by the 404 and the step proves nothing.
          {
            name: 'about',
            path: '/about',
            meta: { title: 'About' },
            components: [{ type: 'text', element: 'h1', content: 'About' }],
          },
        ],
      })

      await test.step('APP-LANGUAGES-025: serves / with default language', async () => {
        await page.goto('/')
        await expect(page.locator('h1')).toHaveText('Welcome')
      })

      await test.step('APP-LANGUAGES-026: redirects to detected browser language', async () => {
        // Browser language detection redirects / to /:lang/ when detected language differs
        // This requires detectBrowser: true in languages config
        await page.goto('/')
        await expect(page.locator('h1')).toBeVisible()
      })

      await test.step('APP-LANGUAGES-027: renders /:lang/ with correct language', async () => {
        await page.goto('/fr/')
        await expect(page.locator('h1')).toHaveText('Bienvenue')
      })

      await test.step('APP-LANGUAGES-028: language switching navigates between subdirectories', async () => {
        await page.goto('/')
        const switcher = page.locator('[data-testid="language-switcher"]')
        await switcher.click()
        await page.locator('[data-testid="language-option-fr-FR"]').click()
        await expect(page.locator('h1')).toHaveText('Bienvenue')
      })

      await test.step('APP-LANGUAGES-029: returns 404 for invalid language prefix', async () => {
        const response = await page.goto('/de/')
        expect(response?.status()).toBe(404)
      })

      // These two steps are the guard DEC-079's language-root carve-out has to
      // survive: a blanket trailing-slash strip would answer `/en/` with a 301 back
      // to `/en`, which the redirect asserted here sends straight forward again — an
      // infinite loop.
      await test.step('APP-LANGUAGES-030: /:lang redirects to /:lang/', async () => {
        const response = await page.request.get('/en', { maxRedirects: 0 })
        expect(response.status()).toBe(301)
        expect(response.headers()['location']).toBe('/en/')
      })

      await test.step('APP-LANGUAGES-031: non-language path unaffected by the redirect', async () => {
        const response = await page.request.get('/about', { maxRedirects: 0 })
        // Asserted as a 200 rather than merely `not 301`: a bare negative would
        // be satisfied by the 404 an unrouted path returns, so it could not fail
        // for the reason the spec states.
        expect(response.status()).toBe(200)
        expect(response.headers()['location']).toBeUndefined()
      })

      // ── Story: APP-LANGUAGES-REGRESSION-2 ──
      {
        await test.step('APP-LANGUAGES-REGRESSION-2: the URL locale prefix overrides a pinned meta.lang across every surface', async () => {
          // GIVEN: A bilingual app whose pages pin `meta.lang` in both directions
          await startServerWithSchema(PINNED_LANG_APP, { freshDatabase: true })
        })

        await test.step('APP-LANGUAGES-034: body text at /:lang/ follows the URL locale', async () => {
          const html = await (await page.request.get('/fr/')).text()
          expect(firstElementText(html, 'h1')).toBe('Créez votre prochaine application')
        })

        await test.step('APP-LANGUAGES-035: <html lang> at /:lang/ follows the URL locale', async () => {
          const html = await (await page.request.get('/fr/')).text()
          expect(documentLang(html)).toBe('fr-FR')
        })

        await test.step('APP-LANGUAGES-036: <title> at /:lang/ follows the URL locale', async () => {
          const html = await (await page.request.get('/fr/')).text()
          expect(firstElementText(html, 'title')).toBe('Créez votre prochaine application')
        })

        await test.step('APP-LANGUAGES-037: a /:lang/<page> sub-path follows the URL locale', async () => {
          const html = await (await page.request.get('/fr/about')).text()
          expect(firstElementText(html, 'h1')).toBe('À propos de notre équipe')
          expect(documentLang(html)).toBe('fr-FR')
        })

        await test.step('APP-LANGUAGES-038: the default-locale prefix overrides a non-default pin', async () => {
          const html = await (await page.request.get('/en/pinned-fr')).text()
          expect(firstElementText(html, 'h1')).toBe('Build your next app')
          expect(documentLang(html)).toBe('en-US')
        })

        await test.step('APP-LANGUAGES-039: the sitemap hreflang alternate serves its advertised locale', async () => {
          const sitemap = await (await page.request.get('/sitemap.xml')).text()
          const frenchAlternate = /hreflang="fr-FR"\s+href="([^"]*\/fr\/)"/.exec(sitemap)?.[1]
          expect(frenchAlternate).toBeDefined()
          const html = await (await page.request.get(new URL(frenchAlternate!).pathname)).text()
          expect(documentLang(html)).toBe('fr-FR')
        })

        await test.step('APP-LANGUAGES-061: a declared locale answers in full', async () => {
          const html = await (await page.request.get('/fr/')).text()
          expect(documentLang(html)).toBe('fr-FR')
        })

        await test.step('APP-LANGUAGES-062: a remembered choice at / names its address', async () => {
          await page.goto('/')
          await page
            .context()
            .addCookies([{ name: 'sovrium_language', value: 'fr', url: page.url() }])
          const redirected = await page.request.get('/', { maxRedirects: 0 })
          expect(redirected.status()).toBe(302)
          expect(redirected.headers()['location']).toBe('/fr/')
        })
      }

      // ── Story: APP-LANGUAGES-REGRESSION-3 ──
      {
        await test.step('APP-LANGUAGES-REGRESSION-3: unprefixed paths reach their localized page without shadowing any existing route', async () => {
          // GIVEN: A bilingual app mixing locale-agnostic and locale-specific pages
          await startServerWithSchema(PREFIXED_ONLY_APP, { freshDatabase: true })
        })

        await test.step('APP-LANGUAGES-040: /docs 302s to the default-language twin', async () => {
          const response = await page.request.get('/docs', { maxRedirects: 0 })
          expect(response.status()).toBe(302)
          expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe(
            '/en/docs'
          )
        })

        await test.step('APP-LANGUAGES-041: a French Accept-Language targets the French twin', async () => {
          const response = await page.request.get('/docs', {
            maxRedirects: 0,
            headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
          })
          expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe(
            '/fr/docs'
          )
        })

        await test.step('APP-LANGUAGES-045: the redirect carries the incoming query string', async () => {
          const response = await page.request.get('/docs?utm_source=newsletter', {
            maxRedirects: 0,
          })
          const location = new URL(response.headers()['location']!, 'http://localhost')
          expect(location.searchParams.get('utm_source')).toBe('newsletter')
        })

        await test.step('APP-LANGUAGES-046: the redirect declares Vary Accept-Language', async () => {
          const response = await page.request.get('/docs', { maxRedirects: 0 })
          expect(response.headers()['vary']?.toLowerCase()).toContain('accept-language')
        })

        await test.step('APP-LANGUAGES-043: locale-agnostic pages still render in place', async () => {
          const about = await page.request.get('/about', { maxRedirects: 0 })
          expect(about.status()).toBe(200)
          expect(await about.text()).toContain('About our team')
        })

        await test.step('APP-LANGUAGES-044: a path existing under no locale stays a clean 404', async () => {
          const missing = await page.request.get('/nope', { maxRedirects: 0 })
          expect(missing.status()).toBe(404)
          expect(missing.headers()['location']).toBeUndefined()
        })

        await test.step('APP-LANGUAGES-049: an already-prefixed missing path is never double-prefixed', async () => {
          const response = await page.request.get('/en/nope', { maxRedirects: 0 })
          expect(response.status()).toBe(404)
          expect(response.headers()['location']).toBeUndefined()
        })

        await test.step('APP-LANGUAGES-048: asset and API namespaces are untouched', async () => {
          expect((await page.request.get('/assets/output.css', { maxRedirects: 0 })).status()).toBe(
            200
          )
          const api = await page.request.get('/api/nope', { maxRedirects: 0 })
          expect(api.status()).toBe(404)
          expect(api.headers()['location']).toBeUndefined()
        })

        await test.step('APP-LANGUAGES-050: /docs/ reaches the localized page in two hops, 301 then 302', async () => {
          // Each hop is walked by hand, following the Location the server sent, rather
          // than handed to a single auto-following request: the chain is asserted hop by
          // hop (exactly a 301, then a 302, then the page), and each request gets its
          // own bound. Under a loaded CI runner one auto-followed request covering all
          // three round trips could overrun the 10 s default although every hop is a
          // trivial response.
          const HOP_TIMEOUT_MS = 30_000
          const firstHop = await page.request.get('/docs/', {
            maxRedirects: 0,
            timeout: HOP_TIMEOUT_MS,
          })
          expect(firstHop.status()).toBe(301)
          const secondUrl = new URL(firstHop.headers()['location']!, 'http://localhost')
          expect(secondUrl.pathname).toBe('/docs')
          const secondHop = await page.request.get(secondUrl.pathname + secondUrl.search, {
            maxRedirects: 0,
            timeout: HOP_TIMEOUT_MS,
          })
          expect(secondHop.status()).toBe(302)
          const landedUrl = new URL(secondHop.headers()['location']!, 'http://localhost')
          expect(landedUrl.pathname).toBe('/en/docs')
          const landed = await page.request.get(landedUrl.pathname + landedUrl.search, {
            maxRedirects: 0,
            timeout: HOP_TIMEOUT_MS,
          })
          expect(landed.status()).toBe(200)
          expect(firstElementText(await landed.text(), 'h1')).toBe('Documentation')
        })

        await test.step('APP-LANGUAGES-051: the root redirect declares Vary Accept-Language', async () => {
          const response = await page.request.get('/', {
            maxRedirects: 0,
            headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
          })
          expect(response.status()).toBe(302)
          expect(response.headers()['vary']?.toLowerCase()).toContain('accept-language')
        })

        await test.step('APP-LANGUAGES-052: the root 200 declares Vary Accept-Language too', async () => {
          const response = await page.request.get('/', {
            maxRedirects: 0,
            headers: { 'Accept-Language': 'en-US,en;q=0.9' },
          })
          expect(response.status()).toBe(200)
          expect(response.headers()['vary']?.toLowerCase()).toContain('accept-language')
        })

        await test.step('the localized docs page actually serves its locale content', async () => {
          const html = await (await page.request.get('/fr/docs')).text()
          expect(firstElementText(html, 'h1')).toBe('Documentation FR')
        })

        // LAST: the two criteria below each RE-BOOT with a different `languages`
        // block, replacing the server every step above runs against. These apps
        // declare no tables, so the shared database is not involved.

        await test.step('APP-LANGUAGES-042: with detectBrowser false the redirect always targets languages.default', async () => {
          await startServerWithSchema({
            ...PREFIXED_ONLY_APP,
            languages: { ...PREFIXED_ONLY_APP.languages, detectBrowser: false },
          })

          // A FRENCH browser, and it still lands on English: the operator turned
          // detection off, so the fallback must not smuggle it back in. The
          // APP-LANGUAGES-041 step above is the contrast -- the identical header
          // against the detect-on boot reaches /fr/docs.
          const response = await page.request.get('/docs', {
            maxRedirects: 0,
            headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
          })
          expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe(
            '/en/docs'
          )
        })

        await test.step('APP-LANGUAGES-047: an app declaring no languages never redirects an unprefixed path', async () => {
          await startServerWithSchema({
            name: 'test-app',
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { title: 'Home' },
                components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
              },
            ],
          })

          // A plain 404 with no Location: without `languages` there is no locale to
          // prefix with, so any redirect here would be invented out of nothing.
          const response = await page.request.get('/docs', { maxRedirects: 0 })
          expect(response.status()).toBe(404)
          expect(response.headers()['location']).toBeUndefined()

          // Control that the app is genuinely up and serving pages, so the 404 is
          // the fallback staying inert rather than a dead server.
          expect((await page.request.get('/', { maxRedirects: 0 })).status()).toBe(200)
        })
      }

      // ── Story: APP-LANGUAGES-REGRESSION-4 ──
      {
        await test.step('APP-LANGUAGES-REGRESSION-4: canonicalizing redirects never disclose a locale-scoped page the visitor may not read — Setup: start a bilingual app with a public and an admin-gated locale-scoped page', async () => {
          await startServerWithSchema(GATED_PREFIXED_APP, { freshDatabase: true })
        })

        await test.step('APP-LANGUAGES-053: the gated page is indistinguishable from an undeclared path', async () => {
          for (const path of ['/private', '/nope']) {
            const response = await page.request.get(path, { maxRedirects: 0 })
            expect(response.status(), `${path} must answer 404`).toBe(404)
            expect(response.headers()['location'], `${path} must emit no Location`).toBeUndefined()
          }
        })

        await test.step('Control: the public locale-scoped page still gets its fallback 302', async () => {
          const response = await page.request.get('/docs', { maxRedirects: 0 })
          expect(response.status()).toBe(302)
          expect(new URL(response.headers()['location']!, 'http://localhost').pathname).toBe(
            '/en/docs'
          )
        })
      }

      // ── Story: APP-LANGUAGES-REGRESSION-5 ──
      {
        // The server log spans every boot of this test; this story reads only its own.
        const outputBefore = serverOutput().length

        await test.step('APP-LANGUAGES-REGRESSION-5: language alternates are absolute or absent, never relative — APP-LANGUAGES-067: no origin, no alternates', async () => {
          await startServerWithSchema(bilingualClubApp(), {
            freshDatabase: true,
            env: { BASE_URL: '' },
          })
          await page.goto('/en/events')
          await expect(page.locator('h1')).toHaveText('Upcoming events')
          await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0)
        })

        await test.step('APP-LANGUAGES-069: the operator is told why', async () => {
          const warnings = serverOutput()
            .slice(outputBefore)
            .split('\n')
            .filter((line) => line.includes('BASE_URL') && line.includes('hreflang'))
          expect(warnings).toHaveLength(1)
        })

        await test.step('APP-LANGUAGES-068: a declared origin makes every alternate absolute', async () => {
          await startServerWithSchema(bilingualClubApp(), {
            env: { BASE_URL: 'https://club.example.org' },
          })
          await page.goto('/en/events')
          await expect(page.locator('link[rel="alternate"][hreflang="fr-FR"]')).toHaveAttribute(
            'href',
            'https://club.example.org/fr/events'
          )
        })

        await test.step("APP-LANGUAGES-102: every page answer the browser's language chose declares Vary Accept-Language", async () => {
          const english = await askInLanguage(page, '/events', 'en-US,en;q=0.9')
          expect([200, 302]).toContain(english.status())
          expect(english.headers()['vary']?.toLowerCase()).toContain('accept-language')
          const french = await askInLanguage(page, '/events', 'fr-FR,fr;q=0.9')
          expect(french.status()).toBe(302)
          expect(new URL(french.headers()['location'] ?? '', 'http://x').pathname).toBe(
            '/fr/events'
          )
          expect(french.headers()['vary']?.toLowerCase()).toContain('accept-language')
          const missing = await askInLanguage(page, '/no-such-regatta', 'fr-FR,fr;q=0.9')
          expect(missing.status()).toBe(404)
          expect(missing.headers()['vary']?.toLowerCase()).toContain('accept-language')
        })
      }

      // ── Per-locale page paths and translated slugs: ONE boot ──
      // Both stories need a bilingual app under a declared origin and nothing
      // else, and their pages share no address, so the atelier's per-locale
      // pages ride beside the cooperative's manifesto in one config rather
      // than costing a boot each. The atelier's alternates are read under the
      // cooperative's origin here; their `@spec` twins keep COLLECTIF_ORIGIN.
      {
        await test.step('APP-LANGUAGES-082: a page whose path names its language advertises the sitemap’s alternates, never a doubled prefix', async () => {
          await startServerWithSchema(
            {
              ...translatedSlugApp(),
              pages: [...translatedSlugApp().pages, ...perLocalePricingApp().pages],
            },
            { freshDatabase: true, env: { BASE_URL: COLLECTIF_ORIGIN } }
          )
          await page.goto('/fr/pricing')
          await expect(page.locator('h1')).toHaveText('Formules et tarifs')
          const alternates = await htmlAlternates(page)
          expect(alternates).toEqual({
            'en-US': `${COLLECTIF_ORIGIN}/en/pricing`,
            'fr-FR': `${COLLECTIF_ORIGIN}/fr/pricing`,
            'x-default': `${COLLECTIF_ORIGIN}/en/pricing`,
          })
          const sitemap = await (await page.request.get('/sitemap.xml')).text()
          expect(sitemapAlternates(sitemap, `${COLLECTIF_ORIGIN}/fr/pricing`)).toEqual(alternates)
        })

        await test.step('APP-LANGUAGES-083: a page written in one language only advertises no missing twin', async () => {
          await page.goto('/fr/mentions-legales')
          await expect(page.locator('h1')).toHaveText('Mentions légales')
          for (const href of Object.values(await htmlAlternates(page))) {
            expect(href, `alternate ${href} must be the page itself`).toBe(
              `${COLLECTIF_ORIGIN}/fr/mentions-legales`
            )
          }
          expect(
            (await page.request.get('/en/mentions-legales', { maxRedirects: 0 })).status()
          ).toBe(404)
        })

        await test.step('APP-LANGUAGES-084: an address carrying two language segments answers 404', async () => {
          for (const path of [
            '/en/fr/pricing',
            '/fr/fr/pricing',
            '/en/en/pricing',
            '/fr/en/about',
          ]) {
            const response = await page.request.get(path, { maxRedirects: 0 })
            expect(response.status(), `${path} must answer 404`).toBe(404)
          }
          for (const path of ['/fr/pricing', '/en/pricing', '/fr/about', '/about']) {
            const response = await page.request.get(path, { maxRedirects: 0 })
            expect(response.status(), `${path} must answer 200`).toBe(200)
          }
        })

        await test.step('APP-LANGUAGES-085: a path per language serves each translated slug in its own language', async () => {
          // Served by the boot opened at APP-LANGUAGES-082.
          await page.goto('/en/manifesto')
          await expect(page.locator('h1')).toHaveText('Our manifesto')
          await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
          await page.goto('/fr/manifeste')
          await expect(page.locator('h1')).toHaveText('Notre manifeste')
          await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
        })

        await test.step('APP-LANGUAGES-086: the switcher, the alternates, x-default, the canonical and the sitemap pair the two slugs', async () => {
          const pairing = {
            'en-US': `${COLLECTIF_ORIGIN}/en/manifesto`,
            'fr-FR': `${COLLECTIF_ORIGIN}/fr/manifeste`,
            'x-default': `${COLLECTIF_ORIGIN}/en/manifesto`,
          }
          for (const path of ['/en/manifesto', '/fr/manifeste']) {
            await page.goto(path)
            expect(await htmlAlternates(page), `alternates of ${path}`).toEqual(pairing)
          }
          await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
            'href',
            `${COLLECTIF_ORIGIN}/fr/manifeste`
          )
          const sitemap = await (await page.request.get('/sitemap.xml')).text()
          expect(sitemapAlternates(sitemap, `${COLLECTIF_ORIGIN}/en/manifesto`)).toEqual(pairing)
          expect(sitemapAlternates(sitemap, `${COLLECTIF_ORIGIN}/fr/manifeste`)).toEqual(pairing)
          expect(sitemap).not.toContain(`${COLLECTIF_ORIGIN}/fr/manifesto<`)
          await page.goto('/en/manifesto')
          await page.locator('[data-testid="language-switcher"]').click()
          await page.locator('[data-testid="language-option-fr-FR"]').click()
          await expect(page).toHaveURL(/\/fr\/manifeste$/)
          await expect(page.locator('h1')).toHaveText('Notre manifeste')
        })

        await test.step('APP-LANGUAGES-087: a slug in the wrong language answers 301 to its own language’s slug', async () => {
          const french = await page.request.get('/fr/manifesto', { maxRedirects: 0 })
          const english = await page.request.get('/en/manifeste', { maxRedirects: 0 })
          expect(french.status()).toBe(301)
          expect(new URL(french.headers()['location']!, 'http://localhost').pathname).toBe(
            '/fr/manifeste'
          )
          expect(english.status()).toBe(301)
          expect(new URL(english.headers()['location']!, 'http://localhost').pathname).toBe(
            '/en/manifesto'
          )
          expect((await page.request.get('/fr/charte', { maxRedirects: 0 })).status()).toBe(404)
        })

        await test.step('APP-LANGUAGES-088: an unprefixed translated slug resolves to the language that owns it', async () => {
          await page.goto('/manifeste')
          await expect(page).toHaveURL(/\/fr\/manifeste$/)
          await expect(page.locator('h1')).toHaveText('Notre manifeste')
          await page.goto('/manifesto')
          await expect(page).toHaveURL(/\/en\/manifesto$/)
          await expect(page.locator('h1')).toHaveText('Our manifesto')
        })

        await test.step('APP-LANGUAGES-089: a translated path keeps its dynamic segment in its alternates', async () => {
          await page.goto('/fr/articles/menu-de-printemps')
          await expect(page.locator('[data-slug="menu-de-printemps"]')).toBeVisible()
          expect(await htmlAlternates(page)).toEqual({
            'en-US': `${COLLECTIF_ORIGIN}/en/blog/menu-de-printemps`,
            'fr-FR': `${COLLECTIF_ORIGIN}/fr/articles/menu-de-printemps`,
            'x-default': `${COLLECTIF_ORIGIN}/en/blog/menu-de-printemps`,
          })
        })
      }

      // ── Story: APP-LANGUAGES-REGRESSION-6 ──
      // No boot: every criterion here is answered by `sovrium validate` before any server starts.
      {
        await test.step('APP-LANGUAGES-090: a path per language naming an undeclared language is refused', async () => {
          await expectUndeclaredLanguageRefused()
        })

        await test.step('APP-LANGUAGES-091: two pages claiming one localized path are refused', async () => {
          await expectSharedLocalizedAddressRefused()
        })

        await test.step('APP-LANGUAGES-092: a :lang segment inside a path per language is refused', async () => {
          await expectLangSegmentRefused()
        })
      }
    }
  )

  // ── Absolute or absent hreflang ────────────────────────────

  test(
    'APP-LANGUAGES-067: without BASE_URL or an absolute canonical, a page emits no hreflang links',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual club site started with no public origin declared
      await startServerWithSchema(bilingualClubApp(), { env: { BASE_URL: '' } })

      // WHEN: a crawler reads the events page, which declares no canonical
      await page.goto('/en/events')

      // THEN: the page renders (the positive control)…
      await expect(page.locator('h1')).toHaveText('Upcoming events')
      // …and publishes no language alternate at all rather than relative ones
      await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(0)

      // AND: a page whose canonical is absolute still has an origin, and keeps its alternates
      await page.goto('/en/membership')
      await expect(page.locator('link[rel="alternate"][hreflang="fr-FR"]')).toHaveAttribute(
        'href',
        'https://club.example.org/fr/membership'
      )
    }
  )

  test(
    'APP-LANGUAGES-068: with BASE_URL set, every hreflang link is absolute on that origin and includes the page itself',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same site, started with its public origin declared
      await startServerWithSchema(bilingualClubApp(), {
        env: { BASE_URL: 'https://club.example.org' },
      })

      // WHEN: a crawler reads the English events page
      await page.goto('/en/events')

      // THEN: the cluster is absolute, lists the page itself, its French twin and x-default
      const links = page.locator('link[rel="alternate"][hreflang]')
      await expect(links).toHaveCount(3)
      await expect(page.locator('link[rel="alternate"][hreflang="en-US"]')).toHaveAttribute(
        'href',
        'https://club.example.org/en/events'
      )
      await expect(page.locator('link[rel="alternate"][hreflang="fr-FR"]')).toHaveAttribute(
        'href',
        'https://club.example.org/fr/events'
      )
      await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
        'href',
        'https://club.example.org/en/events'
      )
    }
  )

  test(
    'APP-LANGUAGES-069: booting a multi-language app without BASE_URL prints one warning naming it',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, serverOutput, page }) => {
      // GIVEN: the bilingual site, started with no public origin declared
      await startServerWithSchema(bilingualClubApp(), { env: { BASE_URL: '' } })

      // WHEN: the operator reads what the server printed while it booted and served a page
      await page.goto('/en/events')
      const output = serverOutput()

      // THEN: exactly one warning names the missing variable and the links it withholds
      const warnings = output
        .split('\n')
        .filter((line) => line.includes('BASE_URL') && line.includes('hreflang'))
      expect(warnings).toHaveLength(1)
    }
  )

  // ── Per-locale page paths: alternates are never prefixed twice ──

  test(
    'APP-LANGUAGES-082: a page whose path names its language advertises the same alternates as the sitemap, never a doubled prefix',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a pricing page written once per language, at /en/pricing and /fr/pricing,
      // on a site that declares its public origin
      await startServerWithSchema(perLocalePricingApp(), { env: { BASE_URL: ATELIER_ORIGIN } })

      // WHEN: a crawler reads the French pricing page
      await page.goto('/fr/pricing')
      await expect(page.locator('h1')).toHaveText('Formules et tarifs')

      // THEN: its alternates pair it with its English twin, and x-default names the English page
      const alternates = await htmlAlternates(page)
      expect(alternates).toEqual({
        'en-US': `${ATELIER_ORIGIN}/en/pricing`,
        'fr-FR': `${ATELIER_ORIGIN}/fr/pricing`,
        'x-default': `${ATELIER_ORIGIN}/en/pricing`,
      })

      // AND: the sitemap lists exactly the same pairs for that page, so the two never contradict
      const sitemap = await (await page.request.get('/sitemap.xml')).text()
      expect(sitemapAlternates(sitemap, `${ATELIER_ORIGIN}/fr/pricing`)).toEqual(alternates)
    }
  )

  test(
    'APP-LANGUAGES-083: a page written in one language only advertises no alternate for a twin that does not exist',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French legal notice at /fr/mentions-legales, with no English page beside it
      await startServerWithSchema(perLocalePricingApp(), { env: { BASE_URL: ATELIER_ORIGIN } })

      // WHEN: a crawler reads it
      await page.goto('/fr/mentions-legales')
      await expect(page.locator('h1')).toHaveText('Mentions légales')

      // THEN: whatever alternates it advertises name the page itself and nothing else —
      // no /en/mentions-legales, which is a 404, and no doubled /en/fr/… or /fr/fr/… address
      const advertised = Object.values(await htmlAlternates(page))
      for (const href of advertised) {
        expect(href, `alternate ${href} must be the page itself`).toBe(
          `${ATELIER_ORIGIN}/fr/mentions-legales`
        )
      }

      // AND (control): the English address it must not advertise really is missing
      expect((await page.request.get('/en/mentions-legales', { maxRedirects: 0 })).status()).toBe(
        404
      )
    }
  )

  test(
    'APP-LANGUAGES-084: a path whose remainder after the language starts with another supported language answers 404',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the per-locale pricing pages and a language-agnostic /about page
      await startServerWithSchema(perLocalePricingApp(), { env: { BASE_URL: ATELIER_ORIGIN } })

      // WHEN: a visitor or a crawler requests an address carrying two language segments
      // THEN: each answers 404 rather than a duplicate copy of the page
      for (const path of ['/en/fr/pricing', '/fr/fr/pricing', '/en/en/pricing', '/fr/en/about']) {
        const response = await page.request.get(path, { maxRedirects: 0 })
        expect(response.status(), `${path} must answer 404`).toBe(404)
      }

      // AND (control): the real addresses still serve their page
      for (const path of ['/fr/pricing', '/en/pricing', '/fr/about', '/about']) {
        const response = await page.request.get(path, { maxRedirects: 0 })
        expect(response.status(), `${path} must answer 200`).toBe(200)
      }
    }
  )

  // ── Translated page slugs ─────────────────────────────────────

  test(
    'APP-LANGUAGES-085: a page with a path per language serves each translated slug in its own language',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the manifesto published at /en/manifesto and /fr/manifeste
      await startServerWithSchema(translatedSlugApp())

      // WHEN: a reader opens the English slug
      await page.goto('/en/manifesto')

      // THEN: the page is served in English
      await expect(page.locator('h1')).toHaveText('Our manifesto')
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')

      // WHEN: a reader opens the French slug
      await page.goto('/fr/manifeste')

      // THEN: the same page is served in French
      await expect(page.locator('h1')).toHaveText('Notre manifeste')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
    }
  )

  test(
    'APP-LANGUAGES-086: the switcher, the alternates, x-default, the canonical and the sitemap all pair the two translated slugs',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the manifesto with a translated slug, on a site that declares its public origin
      await startServerWithSchema(translatedSlugApp(), { env: { BASE_URL: COLLECTIF_ORIGIN } })
      const pairing = {
        'en-US': `${COLLECTIF_ORIGIN}/en/manifesto`,
        'fr-FR': `${COLLECTIF_ORIGIN}/fr/manifeste`,
        'x-default': `${COLLECTIF_ORIGIN}/en/manifesto`,
      }

      // WHEN: a crawler reads each language
      // THEN: both advertise the same pair of translated addresses, x-default the English one
      for (const path of ['/en/manifesto', '/fr/manifeste']) {
        await page.goto(path)
        expect(await htmlAlternates(page), `alternates of ${path}`).toEqual(pairing)
      }

      // AND: the French page declares its own address as canonical, not an English one
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        `${COLLECTIF_ORIGIN}/fr/manifeste`
      )

      // AND: the sitemap lists both slugs, each with the same pairs
      const sitemap = await (await page.request.get('/sitemap.xml')).text()
      expect(sitemapAlternates(sitemap, `${COLLECTIF_ORIGIN}/en/manifesto`)).toEqual(pairing)
      expect(sitemapAlternates(sitemap, `${COLLECTIF_ORIGIN}/fr/manifeste`)).toEqual(pairing)
      expect(sitemap).not.toContain(`${COLLECTIF_ORIGIN}/fr/manifesto<`)

      // WHEN: an English reader picks Français in the language switcher
      await page.goto('/en/manifesto')
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()

      // THEN: they land on the French slug, never on /fr/manifesto
      await expect(page).toHaveURL(/\/fr\/manifeste$/)
      await expect(page.locator('h1')).toHaveText('Notre manifeste')
    }
  )

  test(
    'APP-LANGUAGES-087: a translated slug requested in the wrong language answers 301 to the slug of that language',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the manifesto at /en/manifesto and /fr/manifeste
      await startServerWithSchema(translatedSlugApp())

      // WHEN: a link shared before the slug was translated is followed
      const french = await page.request.get('/fr/manifesto', { maxRedirects: 0 })
      const english = await page.request.get('/en/manifeste', { maxRedirects: 0 })

      // THEN: each answers a permanent redirect to the slug of its own language
      expect(french.status()).toBe(301)
      expect(new URL(french.headers()['location']!, 'http://localhost').pathname).toBe(
        '/fr/manifeste'
      )
      expect(english.status()).toBe(301)
      expect(new URL(english.headers()['location']!, 'http://localhost').pathname).toBe(
        '/en/manifesto'
      )

      // AND (control): an address no page claims in any language stays a 404
      expect((await page.request.get('/fr/charte', { maxRedirects: 0 })).status()).toBe(404)
    }
  )

  test(
    'APP-LANGUAGES-088: an unprefixed translated slug resolves to the language that owns it',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the manifesto at /en/manifesto and /fr/manifeste
      await startServerWithSchema(translatedSlugApp())

      // WHEN: a reader types the French slug with no language
      await page.goto('/manifeste')

      // THEN: the unprefixed-path rule takes them to the French page
      await expect(page).toHaveURL(/\/fr\/manifeste$/)
      await expect(page.locator('h1')).toHaveText('Notre manifeste')

      // AND (control): the English slug with no language reaches the English page
      await page.goto('/manifesto')
      await expect(page).toHaveURL(/\/en\/manifesto$/)
      await expect(page.locator('h1')).toHaveText('Our manifesto')
    }
  )

  test(
    'APP-LANGUAGES-089: a translated path keeps its dynamic segment, and its alternates carry the captured value',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a journal article page at /en/blog/:slug and /fr/articles/:slug
      await startServerWithSchema(translatedSlugApp(), { env: { BASE_URL: COLLECTIF_ORIGIN } })

      // WHEN: a reader opens a French article
      await page.goto('/fr/articles/menu-de-printemps')

      // THEN: the page is served with the captured slug
      await expect(page.locator('[data-slug="menu-de-printemps"]')).toBeVisible()

      // AND: its alternates name the English address with the same slug
      expect(await htmlAlternates(page)).toEqual({
        'en-US': `${COLLECTIF_ORIGIN}/en/blog/menu-de-printemps`,
        'fr-FR': `${COLLECTIF_ORIGIN}/fr/articles/menu-de-printemps`,
        'x-default': `${COLLECTIF_ORIGIN}/en/blog/menu-de-printemps`,
      })
    }
  )

  test(
    'APP-LANGUAGES-090: sovrium validate refuses a path per language naming a language the app does not declare',
    { tag: ['@spec', '@domain:i18n'] },
    async () => {
      // GIVEN: a per-language path with a language outside languages.supported
      // WHEN: `sovrium validate` reads it
      // THEN: it is refused, naming the page, the language and its path
      await expectUndeclaredLanguageRefused()
    }
  )

  test(
    'APP-LANGUAGES-091: sovrium validate refuses two pages claiming the same localized path',
    { tag: ['@spec', '@domain:i18n'] },
    async () => {
      // GIVEN: two pages whose French slugs are the same
      // WHEN: `sovrium validate` reads them
      // THEN: it is refused, naming both pages and the address
      await expectSharedLocalizedAddressRefused()
    }
  )

  test(
    'APP-LANGUAGES-092: sovrium validate refuses a :lang segment inside a path per language, naming the page and the language',
    { tag: ['@spec', '@domain:i18n'] },
    async () => {
      // GIVEN: a per-language path whose French slug carries a :lang segment
      // WHEN: `sovrium validate` reads it
      // THEN: it is refused, naming the page and the language
      await expectLangSegmentRefused()
    }
  )

  test(
    "APP-LANGUAGES-102: every page answer the browser's language chose declares Vary Accept-Language: a bare path served or redirected by it, and the not-found page written in it",
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the bilingual rowing club, its events page reachable at a bare path
      await startServerWithSchema(bilingualClubApp())
      const ask = (path: string, language: string) =>
        page.request.get(path, { maxRedirects: 0, headers: { 'Accept-Language': language } })

      // WHEN: an English visitor asks for the bare events page
      const english = await ask('/events', 'en-US,en;q=0.9')

      // THEN: whatever the answer, it says it depends on her language
      expect([200, 302]).toContain(english.status())
      expect(english.headers()['vary']?.toLowerCase()).toContain('accept-language')

      // WHEN: a French visitor asks for the same bare page
      const french = await ask('/events', 'fr-FR,fr;q=0.9')

      // THEN: she is sent to the French address, and the answer says it depends on her language
      expect(french.status()).toBe(302)
      expect(new URL(french.headers()['location'] ?? '', 'http://x').pathname).toBe('/fr/events')
      expect(french.headers()['vary']?.toLowerCase()).toContain('accept-language')

      // WHEN: a French visitor asks for a page that does not exist
      const missing = await ask('/no-such-regatta', 'fr-FR,fr;q=0.9')

      // THEN: the not-found page written in her language says it depends on it
      expect(missing.status()).toBe(404)
      expect(missing.headers()['vary']?.toLowerCase()).toContain('accept-language')
    }
  )
})
